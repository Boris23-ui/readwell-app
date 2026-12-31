import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  Platform: { OS: 'web' },
  Share: { share: vi.fn() },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn().mockResolvedValue(null),
    setItem: vi.fn().mockResolvedValue(undefined),
    removeItem: vi.fn().mockResolvedValue(undefined),
    multiRemove: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: null, isGuest: false, loading: false }),
}));

vi.mock('./CloudAppContext', () => ({
  useApp: () => ({
    profile: {},
    books: [],
    updateProfile: vi.fn(),
    addBook: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock('@/utils/supabase', () => ({
  supabase: { channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() })), removeChannel: vi.fn() },
  isSupabaseConfigured: () => false,
}));

vi.mock('@/utils/api', () => ({
  fetchFamilyState: vi.fn(),
  setupFamilyApi: vi.fn(),
  addFamilyKidApi: vi.fn(),
  removeFamilyKidApi: vi.fn(),
  joinFamilyAsKidApi: vi.fn(),
  createFamilyTokenOrderApi: vi.fn(),
  purchaseFamilyTokensApi: vi.fn(),
  allocateFamilyTokensApi: vi.fn(),
  shareBookWithKidsApi: vi.fn(),
  reportSharedBookProgressApi: vi.fn(),
  sendKidPresenceApi: vi.fn(),
  sendFamilyMessageApi: vi.fn(),
  markFamilyMessagesReadApi: vi.fn(),
  sendFamilyRewardApi: vi.fn(),
}));

import { resolveEffectiveRole } from './FamilyContext';

describe('resolveEffectiveRole', () => {
  it('always returns kid when activeKidPreviewId is set', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: 'kid_1',
        pendingRole: 'individual',
        accountRole: 'parent',
        viewerRole: 'parent',
        hasFamily: true,
        userId: 'parent_123',
      }),
    ).toBe('kid');
  });

  it('respects pendingRole before profile sync completes', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: 'individual',
        accountRole: 'parent',
        viewerRole: 'parent',
        hasFamily: true,
        userId: 'parent_123',
      }),
    ).toBe('individual');

    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: 'parent',
        accountRole: 'individual',
        viewerRole: 'individual',
        hasFamily: false,
        userId: 'parent_guest_abc',
      }),
    ).toBe('parent');

    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: 'kid',
        accountRole: 'individual',
        viewerRole: 'individual',
        hasFamily: false,
        userId: 'kid_guest_xyz',
      }),
    ).toBe('kid');
  });

  it('keeps explicit individual role even when a family exists (Parent -> Individual switch)', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: 'individual',
        viewerRole: 'parent',
        hasFamily: true,
        userId: 'parent_123',
      }),
    ).toBe('individual');
  });

  it('never leaks shared guest_user family into parent mode when accountRole is undefined', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: undefined,
        viewerRole: 'parent',
        hasFamily: true,
        userId: 'guest_user',
      }),
    ).toBe('individual');
  });

  it('infers parent or kid from family viewerRole for authenticated non-guest users without explicit accountRole', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: undefined,
        viewerRole: 'kid',
        hasFamily: true,
        userId: 'user_abc',
      }),
    ).toBe('kid');

    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: 'parent',
        viewerRole: 'individual',
        hasFamily: false,
        userId: 'user_parent',
      }),
    ).toBe('parent');

    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: undefined,
        viewerRole: 'parent',
        hasFamily: true,
        userId: 'user_parent',
      }),
    ).toBe('parent');
  });

  it('returns explicit parent role even before hasFamily loads', () => {
    expect(
      resolveEffectiveRole({
        activeKidPreviewId: null,
        pendingRole: null,
        accountRole: 'parent',
        viewerRole: null,
        hasFamily: false,
        userId: 'parent_guest_1',
      }),
    ).toBe('parent');
  });
});
