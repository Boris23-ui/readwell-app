import React, { useEffect, useState } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useLanguage } from '@/context/LanguageContext';
import {
  registerDialogHost,
  registerToastHost,
  type AlertDialogRequest,
  type ToastRequest,
} from '@/utils/alert';

export function AppDialogHost() {
  const colors = useColors();
  const { tabBar } = useResponsive();
  const { isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const [dialog, setDialog] = useState<AlertDialogRequest | null>(null);
  const [toast, setToast] = useState<ToastRequest | null>(null);

  useEffect(() => {
    registerDialogHost((req) => {
      setDialog(req);
    });
    registerToastHost((req) => {
      setToast(req);
    });
    return () => {
      registerDialogHost(null);
      registerToastHost(null);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleResolve = (confirmed: boolean) => {
    const current = dialog;
    setDialog(null);
    current?.resolve(confirmed);
  };

  return (
    <>
      {toast && (
        <View
          pointerEvents="box-none"
          style={[styles.toastWrap, { bottom: tabBar.clearance + 14 }]}
          testID="app-toast"
        >
          <View
            style={[
              styles.toastPill,
              {
                backgroundColor:
                  toast.variant === 'error'
                    ? colors.destructive
                    : toast.variant === 'success'
                    ? colors.sageDeep
                    : colors.foreground,
              },
            ]}
          >
            <Feather
              name={
                toast.variant === 'error'
                  ? 'alert-circle'
                  : toast.variant === 'success'
                  ? 'check-circle'
                  : 'info'
              }
              size={15}
              color="#FFFDF8"
            />
            <Text style={styles.toastText}>{toast.message}</Text>
          </View>
        </View>
      )}

      <Modal
        visible={Boolean(dialog)}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => handleResolve(false)}
      >
        <View style={styles.backdrop} testID="app-dialog-modal">
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                shadowColor: colors.shadow,
              },
            ]}
          >
            <Text style={[styles.title, { color: colors.foreground }, dirStyle]}>
              {dialog?.title}
            </Text>
            {dialog?.message ? (
              <Text style={[styles.message, { color: colors.mutedForeground }, dirStyle]}>
                {dialog.message}
              </Text>
            ) : null}

            <View style={styles.actions}>
              {dialog?.kind === 'confirm' && (
                <TouchableOpacity
                  testID="app-dialog-cancel"
                  onPress={() => handleResolve(false)}
                  style={[
                    styles.btn,
                    styles.cancelBtn,
                    { backgroundColor: colors.muted, borderColor: colors.border },
                  ]}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.cancelText, { color: colors.foreground }]}>
                    {dialog.cancelText || t('common.cancel')}
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                testID="app-dialog-confirm"
                onPress={() => handleResolve(true)}
                style={[
                  styles.btn,
                  {
                    backgroundColor: dialog?.destructive
                      ? colors.destructive
                      : colors.primary,
                  },
                ]}
                activeOpacity={0.85}
              >
                <Text style={styles.confirmText}>
                  {dialog?.confirmText || t('common.ok')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  toastWrap: {
    position: 'absolute',
    bottom: 92,
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 99999,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 16,
    maxWidth: 460,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 6,
  },
  toastText: {
    color: '#FFFDF8',
    fontSize: 13.5,
    fontFamily: 'Inter_500Medium',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 22,
    gap: 12,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 8,
  },
  title: {
    fontSize: 19,
    fontFamily: 'Newsreader_700Bold',
  },
  message: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
  },
  btn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    minWidth: 88,
    alignItems: 'center',
  },
  cancelBtn: {
    borderWidth: 1,
  },
  cancelText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  confirmText: {
    color: '#FFFDF8',
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
});
