import { Capacitor, registerPlugin } from '@capacitor/core';

const ApnaBiometric = registerPlugin('ApnaBiometric');

export const Biometric = {
  isNativeAndroid() {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  },

  async isAvailable() {
    if (!this.isNativeAndroid()) return false;
    try {
      const res = await ApnaBiometric.isAvailable();
      return !!res?.available;
    } catch {
      return false;
    }
  },

  async authenticate({
    title = 'Unlock Apna Business',
    subtitle = 'Use Fingerprint, Face Lock or Phone PIN / فنگر پرنٹ، فیس لاک یا فون پن استعمال کریں',
  } = {}) {
    if (!this.isNativeAndroid()) return false;
    try {
      const res = await ApnaBiometric.authenticate({ title, subtitle });
      return !!res?.verified;
    } catch {
      return false;
    }
  },
};
