import { LocalDB } from '../db/storage.js';
import { Api } from './api.js';

function randomId(prefix = 'dev') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function sha256Hex(str) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback simple hash when crypto.subtle is unavailable on non-HTTPS origin
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16)}`;
}

export function detectPlatform() {
  if (typeof window !== 'undefined' && window.apnaPlatform) return window.apnaPlatform;
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'ios';
  return 'web';
}

export const Auth = {
  async getDeviceId() {
    let id = await LocalDB.getMeta('device_id');
    if (!id) {
      id = randomId(detectPlatform());
      await LocalDB.setMeta('device_id', id);
    }
    return id;
  },

  async getSession() {
    return LocalDB.getMeta('session', null);
  },

  async getActiveWorkspace() {
    return LocalDB.getMeta('active_workspace', null);
  },

  async setActiveWorkspace(ws) {
    await LocalDB.setMeta('active_workspace', ws);
  },

  async getWorkspacesList() {
    return LocalDB.getMeta('workspaces_list', []);
  },

  async loginOnline(email, password) {
    const deviceId = await this.getDeviceId();
    const platform = detectPlatform();
    const deviceName = `ApnaApp-${platform}-${deviceId.slice(-6)}`;
    const res = await Api.login(email, password, deviceName);

    const session = {
      token: res.token,
      user: res.user,
      logged_in_at: new Date().toISOString(),
    };
    await LocalDB.setMeta('session', session);

    const wsRes = await Api.workspaces(res.token);
    const list = wsRes.workspaces || [];
    await LocalDB.setMeta('workspaces_list', list);

    return { session, workspaces: list };
  },

  async loginWithOtpReset(email, otp, newPassword) {
    const deviceId = await this.getDeviceId();
    const platform = detectPlatform();
    const deviceName = `ApnaApp-${platform}-${deviceId.slice(-6)}`;
    const res = await Api.resetPasswordWithOtp(email, otp, newPassword, deviceName);

    const session = {
      token: res.token,
      user: res.user,
      logged_in_at: new Date().toISOString(),
    };
    await LocalDB.setMeta('session', session);

    const wsRes = await Api.workspaces(res.token);
    const list = wsRes.workspaces || [];
    await LocalDB.setMeta('workspaces_list', list);

    return { session, workspaces: list };
  },

  async isBiometricEnabled() {
    const val = await LocalDB.getMeta('biometric_lock_enabled', false);
    return !!val;
  },

  async setBiometricEnabled(enabled) {
    await LocalDB.setMeta('biometric_lock_enabled', !!enabled);
  },

  async hasSeenPinPrompt() {
    const val = await LocalDB.getMeta('pin_prompt_seen', false);
    return !!val;
  },

  async markPinPromptSeen() {
    await LocalDB.setMeta('pin_prompt_seen', true);
  },

  async hasOfflinePin() {
    const hash = await LocalDB.getMeta('offline_pin_hash', null);
    return !!hash;
  },

  async setOfflinePin(pin) {
    const clean = String(pin || '').trim();
    if (!/^\d{4,6}$/.test(clean)) {
      throw new Error('PIN must be 4 to 6 digits. / پن 4 سے 6 ہندسوں کا ہونا چاہیے۔');
    }
    const hash = await sha256Hex(`apna-pin::${clean}`);
    await LocalDB.setMeta('offline_pin_hash', hash);
  },

  async verifyOfflinePin(pin) {
    const saved = await LocalDB.getMeta('offline_pin_hash', null);
    if (!saved) return true;
    const hash = await sha256Hex(`apna-pin::${String(pin || '').trim()}`);
    return hash === saved;
  },

  async clearOfflinePin() {
    await LocalDB.deleteMeta('offline_pin_hash');
  },

  async logout() {
    await LocalDB.deleteMeta('session');
    await LocalDB.deleteMeta('active_workspace');
  },
};
