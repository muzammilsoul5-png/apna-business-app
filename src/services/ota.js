import { Capacitor, registerPlugin } from '@capacitor/core';

const ApnaOta = registerPlugin('ApnaOta');

export const Ota = {
  isSupported() {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  },

  async applyUpdate(url, version) {
    if (!this.isSupported()) {
      throw new Error('In-app OTA update is only available on native Android.');
    }
    return ApnaOta.applyUpdate({ url, version });
  },

  async resetToBuiltIn() {
    if (!this.isSupported()) return;
    return ApnaOta.resetToBuiltIn();
  },
};
