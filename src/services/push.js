import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalDB } from '../db/storage.js';
import { SyncEngine } from './sync.js';
import { AppUpdater } from './updater.js';
import { showToast } from '../ui/helpers.js';

let initialized = false;

export const PushService = {
  isSupported() {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  },

  async init() {
    if (initialized || !this.isSupported()) return;
    initialized = true;

    try {
      await PushNotifications.createChannel({
        id: 'apna_business_updates',
        name: 'App Updates & Alerts',
        description: 'Apna Business Manager updates and business notifications',
        importance: 4,
        visibility: 1,
        vibration: true,
      }).catch(() => {});

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'prompt') {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm.receive !== 'granted') {
        return;
      }

      PushNotifications.addListener('registration', async (tokenObj) => {
        const token = tokenObj?.value;
        if (!token) return;
        await LocalDB.setMeta('fcm_token', token);
        SyncEngine.sendDevicePing('ping').catch(() => {});
      });

      PushNotifications.addListener('registrationError', () => {
        // Safely ignored when Firebase google-services.json is not attached yet
      });

      PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const title = notification?.title || 'Apna Business';
        const body = notification?.body || '';
        showToast(body ? `${title}: ${body}` : title);
        if (notification?.data?.type === 'app_update') {
          AppUpdater.check({ manual: false });
        }
      });

      PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const data = action?.notification?.data || {};
        if (data.type === 'app_update') {
          setTimeout(() => AppUpdater.check({ manual: true }), 800);
        }
      });

      await PushNotifications.register();
    } catch {
      // Never block app boot if Firebase is not configured on this build
    }
  },
};
