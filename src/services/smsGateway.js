import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalDB } from '../db/storage.js';
import { Api } from './api.js';
import { Auth } from './auth.js';

const ApnaSmsGateway = registerPlugin('ApnaSmsGateway');

let pollTimer = null;
let busy = false;
const listeners = new Set();

export const SmsGatewayState = {
  enabled: false,
  running: false,
  intervalSec: 15,
  lastStatus: 'Idle',
  sentToday: 0,
  dailyCap: 350,
  pendingCount: 0,
  lastSentTo: null,
  lastSentAt: null,
  lastError: null,
};

function emit() {
  for (const fn of listeners) {
    try {
      fn({ ...SmsGatewayState });
    } catch {}
  }
}

export const SmsGateway = {
  isSupported() {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  },

  onChange(fn) {
    listeners.add(fn);
    fn({ ...SmsGatewayState });
    return () => listeners.delete(fn);
  },

  async isEnabled() {
    const [enabled, interval] = await Promise.all([
      LocalDB.getMeta('sms_gateway_enabled', false),
      LocalDB.getMeta('sms_gateway_interval', 15),
    ]);
    SmsGatewayState.enabled = !!enabled;
    SmsGatewayState.intervalSec = Math.max(12, Number(interval) || 15);
    return SmsGatewayState.enabled;
  },

  async setIntervalSec(sec) {
    const clean = Math.max(12, Math.min(60, Number(sec) || 15));
    SmsGatewayState.intervalSec = clean;
    await LocalDB.setMeta('sms_gateway_interval', clean);
    if (SmsGatewayState.enabled) {
      await this.start();
    }
    emit();
  },

  async setEnabled(enabled) {
    SmsGatewayState.enabled = !!enabled;
    await LocalDB.setMeta('sms_gateway_enabled', !!enabled);
    if (enabled) {
      await this.start();
    } else {
      this.stop();
    }
  },

  async hasPermission() {
    if (!this.isSupported()) return false;
    try {
      const res = await ApnaSmsGateway.checkSmsPermission();
      return !!res?.granted;
    } catch {
      return false;
    }
  },

  async requestPermission() {
    if (!this.isSupported()) return false;
    try {
      const res = await ApnaSmsGateway.requestSmsPermission();
      return !!res?.granted;
    } catch {
      return false;
    }
  },

  async sendTestSms(phone, message) {
    if (!this.isSupported()) {
      throw new Error('SIM SMS Gateway only works on Android phones.');
    }
    const granted = (await this.hasPermission()) || (await this.requestPermission());
    if (!granted) {
      throw new Error('Please allow SMS permission on your Android phone first.');
    }
    return ApnaSmsGateway.sendSms({ phone: String(phone).trim(), message: String(message).trim() });
  },

  async pollOnce() {
    if (busy) return { busy: true };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      SmsGatewayState.lastStatus = 'Offline';
      emit();
      return { error: 'Offline' };
    }

    const [session, active, deviceId] = await Promise.all([
      Auth.getSession(),
      Auth.getActiveWorkspace(),
      Auth.getDeviceId(),
    ]);
    if (!session?.token || !active || active.is_demo) {
      SmsGatewayState.lastStatus = 'Login required';
      emit();
      return { error: 'Login required' };
    }

    busy = true;
    try {
      const res = await Api.smsGatewayPull(session.token, active.business_id, deviceId);
      SmsGatewayState.dailyCap = Number(res.daily_cap ?? 350);
      SmsGatewayState.sentToday = Number(res.sent_today ?? 0);
      SmsGatewayState.pendingCount = Number(res.pending_count ?? 0);
      SmsGatewayState.lastError = null;

      const sms = res.sms;
      if (!sms || !sms.id || !sms.phone || !sms.message) {
        SmsGatewayState.lastStatus = 'Queue empty (Up to date)';
        emit();
        return { empty: true, pending: SmsGatewayState.pendingCount };
      }

      if (!this.isSupported()) {
        SmsGatewayState.lastError = 'Run on Android Mobile App to send via SIM.';
        SmsGatewayState.lastStatus = 'Android required';
        await Api.smsGatewayStatus(session.token, active.business_id, sms.id, 'pending', 'Pulled on non-Android').catch(() => {});
        emit();
        return { error: SmsGatewayState.lastError };
      }

      const granted = (await this.hasPermission()) || (await this.requestPermission());
      if (!granted) {
        SmsGatewayState.lastError = 'SMS permission denied on phone.';
        SmsGatewayState.lastStatus = 'Permission denied';
        await Api.smsGatewayStatus(session.token, active.business_id, sms.id, 'pending', 'Permission denied').catch(() => {});
        emit();
        return { error: SmsGatewayState.lastError };
      }

      try {
        await ApnaSmsGateway.sendSms({ phone: sms.phone, message: sms.message });
        await Api.smsGatewayStatus(session.token, active.business_id, sms.id, 'sent');
        SmsGatewayState.sentToday += 1;
        SmsGatewayState.pendingCount = Math.max(0, SmsGatewayState.pendingCount - 1);
        SmsGatewayState.lastSentTo = sms.recipient_name ? `${sms.recipient_name} (${sms.phone})` : sms.phone;
        SmsGatewayState.lastSentAt = new Date().toLocaleTimeString();
        SmsGatewayState.lastStatus = `Sent to ${sms.phone} at ${SmsGatewayState.lastSentAt}`;
        emit();
        return { sent: true, sms };
      } catch (sendErr) {
        const errMsg = String(sendErr?.message || 'SIM send failed').slice(0, 240);
        SmsGatewayState.lastError = errMsg;
        SmsGatewayState.lastStatus = 'Send failed';
        await Api.smsGatewayStatus(session.token, active.business_id, sms.id, 'failed', errMsg).catch(() => {});
        emit();
        return { error: errMsg };
      }
    } catch (err) {
      SmsGatewayState.lastError = err?.message || 'Gateway poll error';
      SmsGatewayState.lastStatus = 'Error';
      emit();
      return { error: SmsGatewayState.lastError };
    } finally {
      busy = false;
    }
  },

  async start() {
    if (!this.isSupported()) {
      SmsGatewayState.running = false;
      SmsGatewayState.lastStatus = 'Android phone required';
      emit();
      return false;
    }
    const granted = (await this.hasPermission()) || (await this.requestPermission());
    if (!granted) {
      SmsGatewayState.enabled = false;
      SmsGatewayState.running = false;
      SmsGatewayState.lastError = 'SMS permission denied. Allow SMS permission in Android Settings.';
      SmsGatewayState.lastStatus = 'Permission denied';
      emit();
      return false;
    }

    if (pollTimer) clearInterval(pollTimer);
    SmsGatewayState.enabled = true;
    SmsGatewayState.running = true;
    SmsGatewayState.lastError = null;
    SmsGatewayState.lastStatus = `Listening (every ${SmsGatewayState.intervalSec}s)`;
    emit();

    this.pollOnce().catch(() => {});
    pollTimer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, Math.max(12, SmsGatewayState.intervalSec) * 1000);
    return true;
  },

  stop() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    SmsGatewayState.enabled = false;
    SmsGatewayState.running = false;
    SmsGatewayState.lastStatus = 'Stopped';
    emit();
  },
};
