import { Alert, Platform } from 'react-native';

export interface AlertDialogRequest {
  kind: 'alert' | 'confirm';
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  resolve: (confirmed: boolean) => void;
}

export interface ToastRequest {
  message: string;
  variant?: 'info' | 'success' | 'error';
}

type DialogHostHandler = (request: AlertDialogRequest) => void;
type ToastHostHandler = (request: ToastRequest) => void;

let dialogHost: DialogHostHandler | null = null;
let toastHost: ToastHostHandler | null = null;

export function registerDialogHost(handler: DialogHostHandler | null): void {
  dialogHost = handler;
}

export function registerToastHost(handler: ToastHostHandler | null): void {
  toastHost = handler;
}

export function showToast(message: string, variant: ToastRequest['variant'] = 'info'): void {
  if (toastHost) {
    toastHost({ message, variant });
    return;
  }
  if (Platform.OS !== 'web') {
    Alert.alert(variant === 'error' ? 'Notice' : 'ReadWell', message);
  }
}

export function showAlert(title: string, message?: string): Promise<void> {
  if (Platform.OS !== 'web') {
    return new Promise((resolve) => {
      Alert.alert(title, message, [
        { text: 'OK', onPress: () => resolve() },
      ], {
        cancelable: true,
        onDismiss: () => resolve(),
      });
    });
  }

  if (dialogHost) {
    return new Promise((resolve) => {
      dialogHost!({
        kind: 'alert',
        title,
        message,
        confirmText: 'OK',
        resolve: () => resolve(),
      });
    });
  }

  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    window.confirm(message ? `${title}\n\n${message}` : title);
  } else {
    console.warn(`[ReadWell Alert] ${title}${message ? `: ${message}` : ''}`);
  }
  return Promise.resolve();
}

export interface ConfirmActionOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}

export function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  const {
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    destructive = false,
  } = options;

  if (Platform.OS !== 'web') {
    return new Promise((resolve) => {
      Alert.alert(
        title,
        message,
        [
          { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
          {
            text: confirmText,
            style: destructive ? 'destructive' : 'default',
            onPress: () => resolve(true),
          },
        ],
        {
          cancelable: true,
          onDismiss: () => resolve(false),
        },
      );
    });
  }

  if (dialogHost) {
    return new Promise((resolve) => {
      dialogHost!({
        kind: 'confirm',
        title,
        message,
        confirmText,
        cancelText,
        destructive,
        resolve,
      });
    });
  }

  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return Promise.resolve(
      window.confirm(message ? `${title}\n\n${message}` : title),
    );
  }
  return Promise.resolve(false);
}
