import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useGlobalSearchParams, usePathname, useRouter, useSegments } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { supabase, isSupabaseConfigured } from '../utils/supabase';
import { setApiGuestId } from '../utils/api';
import { extractSupabaseAuthCallback, getNativeRedirectUrl } from '../utils/deepLink';

// Ensure any redirect from auth sessions completes properly on web
WebBrowser.maybeCompleteAuthSession();

const GUEST_MODE_KEY = '@readwell/guest-mode';
const LOCAL_USER_KEY = '@readwell/local-user';

export interface AuthUser {
  uid: string;
  id: string;
  email: string | null;
  displayName?: string | null;
  photoUrl?: string | null;
  provider?: 'google' | 'apple' | 'password' | 'guest';
  preferredLanguage?: string | null;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isGuest: boolean;
  continueAsGuest: (opts?: { distinctRole?: 'parent' | 'kid' | 'individual' }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    preferredLanguage?: string,
    accountRole?: 'individual' | 'parent',
  ) => Promise<{ confirmationRequired?: boolean } | void>;
  signOut: () => Promise<void>;
  devBypassLogin: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isGuest: false,
  continueAsGuest: async () => {},
  signInWithGoogle: async () => {},
  signInWithApple: async () => {},
  signIn: async () => {},
  signUp: async () => {},
  signOut: async () => {},
  devBypassLogin: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isGuest, setIsGuest] = useState(false);
  const segments = useSegments();
  const pathname = usePathname();
  const globalParams = useGlobalSearchParams<{
    redirect?: string | string[];
    role?: string | string[];
    invite?: string | string[];
  }>();
  const router = useRouter();

  const extractAuthUser = useCallback((supabaseUser: any): AuthUser => {
    const meta = supabaseUser.user_metadata || {};
    const appMeta = supabaseUser.app_metadata || {};
    const isGoogle = appMeta.provider === 'google' || meta.iss?.includes('google');
    const isApple = appMeta.provider === 'apple' || meta.iss?.includes('apple');

    let provider: 'google' | 'apple' | 'password' | 'guest' = 'password';
    if (isGoogle) provider = 'google';
    else if (isApple) provider = 'apple';

    return {
      uid: supabaseUser.id,
      id: supabaseUser.id,
      email: supabaseUser.email ?? null,
      displayName: meta.full_name || meta.name || meta.display_name || supabaseUser.email?.split('@')[0] || 'Reader',
      photoUrl: meta.avatar_url || meta.picture || null,
      provider,
      preferredLanguage:
        typeof meta.preferred_language === 'string' && meta.preferred_language.trim()
          ? meta.preferred_language.trim()
          : null,
    };
  }, []);

  const completeSupabaseCallbackUrl = useCallback(
    async (urlStr: string): Promise<boolean> => {
      if (!isSupabaseConfigured() || !urlStr) return false;
      const { accessToken, refreshToken, code, errorDescription } =
        extractSupabaseAuthCallback(urlStr);

      if (errorDescription) {
        throw new Error(errorDescription);
      }

      if (accessToken && refreshToken) {
        const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (sessionErr) throw sessionErr;
        if (sessionData.user) {
          const authUser = extractAuthUser(sessionData.user);
          setUser(authUser);
          setIsGuest(false);
          await AsyncStorage.removeItem(GUEST_MODE_KEY);
          return true;
        }
      }

      if (code) {
        const { data: sessionData, error: sessionErr } =
          await supabase.auth.exchangeCodeForSession(code);
        if (sessionErr) throw sessionErr;
        if (sessionData.user) {
          const authUser = extractAuthUser(sessionData.user);
          setUser(authUser);
          setIsGuest(false);
          await AsyncStorage.removeItem(GUEST_MODE_KEY);
          return true;
        }
      }

      return false;
    },
    [extractAuthUser],
  );

  // Load saved session or guest mode on mount
  useEffect(() => {
    let isMounted = true;

    const initAuth = async () => {
      try {
        const guestVal = await AsyncStorage.getItem(GUEST_MODE_KEY);
        if (guestVal === 'true' && isMounted) {
          setIsGuest(true);
        }

        let restoredSessionUser = false;
        if (isSupabaseConfigured()) {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user && isMounted) {
            const authUser = extractAuthUser(session.user);
            setApiGuestId(authUser.uid);
            setUser(authUser);
            restoredSessionUser = true;
          }
        }
        if (!restoredSessionUser) {
          // Check for saved local/offline/distinct-guest user
          const savedUserRaw = await AsyncStorage.getItem(LOCAL_USER_KEY);
          if (savedUserRaw && isMounted) {
            try {
              const parsed = JSON.parse(savedUserRaw);
              if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string' && parsed.id.trim()) {
                const restoredUser: AuthUser = {
                  uid: parsed.uid || parsed.id,
                  id: parsed.id.trim(),
                  email: typeof parsed.email === 'string' ? parsed.email : null,
                  displayName: typeof parsed.displayName === 'string' ? parsed.displayName : null,
                  photoUrl: typeof parsed.photoUrl === 'string' ? parsed.photoUrl : null,
                  provider: parsed.provider || 'guest',
                };
                setApiGuestId(restoredUser.uid);
                setUser(restoredUser);
              }
            } catch {}
          }
        }
      } catch (err) {
        console.warn('Error initializing auth:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initAuth();

    // Listen to Supabase auth changes
    let authListener: { subscription: { unsubscribe: () => void } } | null = null;
    if (isSupabaseConfigured()) {
      const { data } = supabase.auth.onAuthStateChange(async (_event, session) => {
        if (session?.user) {
          setUser(extractAuthUser(session.user));
          setIsGuest(false);
        } else {
          setUser(null);
        }
        setLoading(false);
      });
      authListener = data;
    }

    return () => {
      isMounted = false;
      authListener?.subscription.unsubscribe();
    };
  }, []);

  // Handle incoming Supabase auth deep links (OAuth, email confirmation, password reset) on native
  useEffect(() => {
    if (Platform.OS === 'web' || !isSupabaseConfigured()) return;

    let active = true;
    const handleUrl = (url: string | null | undefined) => {
      if (!active || !url) return;
      completeSupabaseCallbackUrl(url).catch((err) => {
        console.warn('Failed to complete Supabase auth deep link:', err);
      });
    };

    Linking.getInitialURL()
      .then((initialUrl) => handleUrl(initialUrl))
      .catch((err) => {
        console.warn('Error reading initial deep link URL:', err);
      });

    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleUrl(url);
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [completeSupabaseCallbackUrl]);

  // Keep API guest/user identity header synchronized with auth state
  useEffect(() => {
    setApiGuestId(user?.uid || 'guest_user');
  }, [user?.uid, isGuest]);

  // Navigation guard (preserves deep-link redirect targets like /billing?plan=pro&cycle=annual)
  useEffect(() => {
    if (loading) return;

    const inAuthGroup = segments[0] === 'login';
    const isAuthenticated = Boolean(user || isGuest);

    const resolveWebLocationPath = () => {
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
        return `${window.location.pathname}${window.location.search || ''}`;
      }
      return pathname || '/';
    };

    const rawRedirectParam = Array.isArray(globalParams.redirect)
      ? globalParams.redirect[0]
      : globalParams.redirect;

    const safeRedirect =
      rawRedirectParam && rawRedirectParam.startsWith('/') && !rawRedirectParam.startsWith('//') && !rawRedirectParam.startsWith('/login')
        ? rawRedirectParam
        : '/';

    if (!isAuthenticated && !inAuthGroup) {
      const currentTarget = resolveWebLocationPath();
      if (currentTarget && currentTarget !== '/' && !currentTarget.startsWith('/login')) {
        router.replace({ pathname: '/login', params: { redirect: currentTarget } } as any);
      } else {
        router.replace('/login');
      }
    } else if (isAuthenticated && inAuthGroup) {
      const roleParam = Array.isArray(globalParams.role) ? globalParams.role[0] : globalParams.role;
      const inviteParam = Array.isArray(globalParams.invite) ? globalParams.invite[0] : globalParams.invite;
      const hasRoleSwitchIntent = Boolean(roleParam || inviteParam);
      if ((isGuest || user?.provider === 'guest') && hasRoleSwitchIntent) {
        return;
      }
      router.replace(safeRedirect as any);
    }
  }, [user, loading, segments, isGuest, pathname, globalParams.redirect, globalParams.role, globalParams.invite, router]);

  const continueAsGuest = async (opts?: { distinctRole?: 'parent' | 'kid' | 'individual' }) => {
    await AsyncStorage.setItem(GUEST_MODE_KEY, 'true');
    if (opts?.distinctRole) {
      const guestUid = `${opts.distinctRole}_guest_${Math.random().toString(36).slice(2, 10)}`;
      const localGuestUser: AuthUser = {
        uid: guestUid,
        id: guestUid,
        email: null,
        displayName: opts.distinctRole === 'parent' ? 'Parent' : 'Reader',
        photoUrl: null,
        provider: 'guest',
      };
      setApiGuestId(guestUid);
      await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(localGuestUser));
      setUser(localGuestUser);
    } else {
      await AsyncStorage.removeItem(LOCAL_USER_KEY);
      setApiGuestId('guest_user');
      setUser(null);
    }
    setIsGuest(true);
  };

  const signInWithGoogle = async () => {
    if (isSupabaseConfigured()) {
      if (Platform.OS === 'web') {
        const redirectUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            queryParams: {
              access_type: 'offline',
              prompt: 'consent',
            },
          },
        });
        if (error) throw error;
        return;
      }

      // Native iOS / Android OAuth Flow with expo-web-browser
      const redirectUrl = getNativeRedirectUrl('/');
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          skipBrowserRedirect: true,
        },
      });

      if (error) throw error;

      if (data?.url) {
        const res = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);
        if (res.type === 'success' && res.url) {
          const completed = await completeSupabaseCallbackUrl(res.url);
          if (completed) return;
        }
      }
    } else {
      // Offline / Local Demo Google Auth experience
      const demoGoogleUser: AuthUser = {
        uid: 'google_reader_' + Math.floor(1000 + Math.random() * 9000),
        id: 'google_reader_' + Math.floor(1000 + Math.random() * 9000),
        email: 'reader.google@gmail.com',
        displayName: 'Google Reader',
        photoUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop&q=80',
        provider: 'google',
      };
      await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(demoGoogleUser));
      await AsyncStorage.removeItem(GUEST_MODE_KEY);
      setUser(demoGoogleUser);
      setIsGuest(false);
    }
  };

  const signInWithApple = async () => {
    if (isSupabaseConfigured()) {
      if (Platform.OS === 'web') {
        const redirectUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'apple',
          options: {
            redirectTo: redirectUrl,
          },
        });
        if (error) throw error;
        return;
      }

      // Native iOS / Android OAuth Flow with expo-web-browser
      const redirectUrl = getNativeRedirectUrl('/');
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: {
          redirectTo: redirectUrl,
          skipBrowserRedirect: true,
        },
      });

      if (error) throw error;

      if (data?.url) {
        const res = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);
        if (res.type === 'success' && res.url) {
          const completed = await completeSupabaseCallbackUrl(res.url);
          if (completed) return;
        }
      }
    } else {
      // Offline / Local Demo Apple Auth experience
      const demoAppleUser: AuthUser = {
        uid: 'apple_reader_' + Math.floor(1000 + Math.random() * 9000),
        id: 'apple_reader_' + Math.floor(1000 + Math.random() * 9000),
        email: 'reader.apple@icloud.com',
        displayName: 'Apple Reader',
        photoUrl: null,
        provider: 'apple',
      };
      await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(demoAppleUser));
      await AsyncStorage.removeItem(GUEST_MODE_KEY);
      setUser(demoAppleUser);
      setIsGuest(false);
    }
  };

  const signIn = async (email: string, password: string) => {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (data.user) {
        setUser(extractAuthUser(data.user));
        setIsGuest(false);
      }
    } else {
      // Offline/demo fallback login
      const localUser: AuthUser = {
        uid: 'user_' + Math.abs(email.split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)),
        id: 'user_' + Math.abs(email.split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)),
        email,
        displayName: email.split('@')[0],
        provider: 'password',
      };
      await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(localUser));
      setUser(localUser);
      setIsGuest(false);
    }
  };

  const signUp = async (
    email: string,
    password: string,
    preferredLanguage?: string,
    accountRole?: 'individual' | 'parent',
  ): Promise<{ confirmationRequired?: boolean } | void> => {
    const cleanLanguage =
      typeof preferredLanguage === 'string' && preferredLanguage.trim()
        ? preferredLanguage.trim()
        : undefined;
    const resolvedRole: 'individual' | 'parent' = accountRole === 'parent' ? 'parent' : 'individual';
    if (isSupabaseConfigured()) {
      const emailRedirectTo =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? `${window.location.origin}/login`
          : getNativeRedirectUrl('/login');
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo,
          data: {
            display_name: email.split('@')[0],
            account_role: resolvedRole,
            ...(cleanLanguage ? { preferred_language: cleanLanguage } : {}),
          },
        },
      });
      if (error) throw error;
      if (data.session?.user) {
        await AsyncStorage.removeItem(GUEST_MODE_KEY);
        setUser(extractAuthUser(data.session.user));
        setIsGuest(false);
        return { confirmationRequired: false };
      }
      if (data.user && !data.session) {
        return { confirmationRequired: true };
      }
    } else {
      // Offline/demo fallback signup
      const localUser: AuthUser = {
        uid: 'user_' + Math.abs(email.split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)),
        id: 'user_' + Math.abs(email.split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)),
        email,
        displayName: email.split('@')[0],
        provider: 'password',
        ...(cleanLanguage ? { preferredLanguage: cleanLanguage } : {}),
      };
      await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(localUser));
      await AsyncStorage.removeItem(GUEST_MODE_KEY);
      setUser(localUser);
      setIsGuest(false);
      return { confirmationRequired: false };
    }
  };

  const signOut = async () => {
    if (isSupabaseConfigured()) {
      await supabase.auth.signOut();
    }
    await AsyncStorage.multiRemove([
      LOCAL_USER_KEY,
      GUEST_MODE_KEY,
      '@readwell/pending-parent-setup',
      '@readwell/pending-kid-invite',
      '@readwell/pending-role-selection',
    ]);
    setApiGuestId('guest_user');
    setUser(null);
    setIsGuest(false);
  };

  const devBypassLogin = async () => {
    const devUser: AuthUser = {
      uid: 'dev_admin_001',
      id: 'dev_admin_001',
      email: 'developer@readwell.app',
      displayName: 'Developer',
      provider: 'password',
    };
    await AsyncStorage.setItem(LOCAL_USER_KEY, JSON.stringify(devUser));
    await AsyncStorage.removeItem(GUEST_MODE_KEY);
    setUser(devUser);
    setIsGuest(false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isGuest,
        continueAsGuest,
        signInWithGoogle,
        signInWithApple,
        signIn,
        signUp,
        signOut,
        devBypassLogin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
