import { useCallback, useEffect, useRef } from 'react';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

/**
 * OTP autofill for the PLP web app running inside a WebView.
 *
 * Web → app : { type: 'OTP_LISTEN_START', length } when the OTP step opens,
 *             { type: 'OTP_LISTEN_STOP' } when it closes (resend = STOP + START).
 * App → web : window event 'pratham:otp-received' with detail { otp }.
 *
 * The SMS is read with Android's SMS User Consent API (native module
 * SmsUserConsent): the user taps "Allow" on a system sheet, no SMS permission.
 * The web page only fills the boxes; the user still taps Verify.
 */
const { SmsUserConsent } = NativeModules;
const OTP_RECEIVED_EVENT = 'pratham:otp-received';
const DEFAULT_OTP_LENGTH = 4;

// "Your OTP for registration is 4379. Please enter ..." → "4379"
export const extractOtp = (smsText, length = DEFAULT_OTP_LENGTH) => {
  if (!smsText) return null;
  const match = String(smsText).match(new RegExp(`\\b(\\d{${length}})\\b`));
  return match ? match[1] : null;
};

const isSupported = Platform.OS === 'android' && !!SmsUserConsent;

export const useWebViewOtpAutofill = (webViewRef) => {
  const activeRef = useRef(false);
  const lengthRef = useRef(DEFAULT_OTP_LENGTH);

  useEffect(() => {
    if (!isSupported) return undefined;
    const emitter = new NativeEventEmitter(SmsUserConsent);
    const subscription = emitter.addListener(
      'SmsUserConsent',
      ({ status, message } = {}) => {
        if (!activeRef.current) return;
        activeRef.current = false; // one SMS per listen; resend starts a new one
        if (status !== 'received') return; // denied / timeout: user types it
        const otp = extractOtp(message, lengthRef.current);
        if (!otp) return;
        // otp is digits only, so it is safe to embed in the script
        webViewRef.current?.injectJavaScript(
          `window.dispatchEvent(new CustomEvent('${OTP_RECEIVED_EVENT}', { detail: { otp: '${otp}' } })); true;`
        );
      }
    );
    return () => {
      subscription.remove();
      activeRef.current = false;
      SmsUserConsent.stopListening();
    };
  }, [webViewRef]);

  /** Returns true when the message was an OTP message and has been handled. */
  const handleOtpMessage = useCallback((message) => {
    if (message?.type === 'OTP_LISTEN_START') {
      if (!isSupported) return true;
      const length = Number(message.length);
      lengthRef.current =
        Number.isInteger(length) && length >= 4 && length <= 8
          ? length
          : DEFAULT_OTP_LENGTH;
      activeRef.current = true;
      SmsUserConsent.startListening().catch(() => {
        activeRef.current = false;
      });
      return true;
    }
    if (message?.type === 'OTP_LISTEN_STOP') {
      if (!isSupported) return true;
      activeRef.current = false;
      SmsUserConsent.stopListening();
      return true;
    }
    return false;
  }, []);

  return handleOtpMessage;
};
