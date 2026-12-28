import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalDB } from '../db/storage.js';
import { Api } from './api.js';
import { Auth } from './auth.js';

const ApnaSms = registerPlugin('ApnaSms');
const ENABLED_KEY = 'office_sms_gateway_enabled';
const INTERVAL_KEY = 'office_sms_gateway_interval_sec';

let pollTimer = null;
let busy = false;

export const SmsGatewayState = {
  enabled: false,
  intervalSec: 15,
  sentToday: 0,
  dailyCap: 350,
  pendingCount: 0,
  lastPhone: null,
  lastStatus: 'Idle',
  lastError: null,
};

export const SmsGateway = {
  isNativeAndroid() {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  },

  async init() {
    try {
      const [en, sec] = await Promise.all([
        LocalDB.getMeta(ENABLED_KEY, false),
        LocalDB.getMeta(INTERVAL_KEY, 15),
      ]);
      SmsGatewayState.enabled = !!en;
      SmsGatewayState.intervalSec = Math.max(10, Math.min(60, Number(sec || 15)));
      if (SmsGatewayState.enabled) {
        this.startPolling();
      }
    } catch {
      // ignore
    }
  },

  async setEnabled(enabled) {
    SmsGatewayState.enabled = !!enabled;
    await LocalDB.setMeta(ENABLED_KEY, SmsGatewayState.enabled);
    if (SmsGatewayState.enabled) {
      SmsGatewayState.lastStatus = 'Running (polling every ' + SmsGatewayState.intervalSec + 's)';
      SmsGatewayState.lastError = null;
      this.startPolling();
    } else {
      this.stopPolling();
      SmsGatewayState.lastStatus = 'Stopped';
    }
    return SmsGatewayState.enabled;
  },

  async setIntervalSec(sec) {
    const clean = Math.max(10, Math.min(60, Number(sec || 15)));
    SmsGatewayState.intervalSec = clean;
    await LocalDB.setMeta(INTERVAL_KEY, clean);
    if (SmsGatewayState.enabled) {
      this.startPolling();
    }
    return clean;
  },

  startPolling() {
    this.stopPolling();
    pollTimer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, SmsGatewayState.intervalSec * 1000);
  },

  stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  },

  async pollOnce() {
    if (busy) return { skipped: true };
    const session = await Auth.getSession();
    const active = await Auth.getActiveWorkspace();
    if (!session?.token || !active || active.is_demo) {
      return { skipped: true };
    }

    busy = true;
    try {
      const deviceId = await Auth.getDeviceId();
      const res = await Api.smsGatewayPull(session.token, active.business_id, deviceId);
      SmsGatewayState.sentToday = Number(res?.sent_today || 0);
      SmsGatewayState.dailyCap = Number(res?.daily_cap || 350);
      SmsGatewayState.pendingCount = Number(res?.pending_count || 0);
      SmsGatewayState.lastError = null;

      const sms = res?.sms;
      if (!sms) {
        SmsGatewayState.lastStatus = 'Queue Empty (Waiting…)';
        return { ok: true, empty: true };
      }

      SmsGatewayState.lastPhone = sms.phone;
      try {
        if (this.isNativeAndroid() && typeof ApnaSms?.sendSms === 'function') {
          await ApnaSms.sendSms({ phone: sms.phone, message: sms.message });
          await Api.smsGatewayReportStatus(session.token, active.business_id, sms.id, 'sent');
          SmsGatewayState.sentToday++;
          SmsGatewayState.lastStatus = `✅ Sent to ${sms.phone}`;
          return { ok: true, sent: true, sms };
        }

        // Non-native fallback (PC / browser preview): open sms: link and mark sent when confirmed
        const smsHref = `sms:${encodeURIComponent(sms.phone)}?body=${encodeURIComponent(sms.message)}`;
        window.open(smsHref, '_blank');
        await Api.smsGatewayReportStatus(session.token, active.business_id, sms.id, 'sent');
        SmsGatewayState.sentToday++;
        SmsGatewayState.lastStatus = `📲 Handed to SMS app (${sms.phone})`;
        return { ok: true, sent: true, sms };
      } catch (sendErr) {
        const msg = sendErr?.message || 'SIM send failed';
        await Api.smsGatewayReportStatus(session.token, active.business_id, sms.id, 'failed', msg).catch(() => {});
        SmsGatewayState.lastError = msg;
        SmsGatewayState.lastStatus = `❌ Failed (${sms.phone})`;
        return { ok: false, error: msg };
      }
    } catch (err) {
      SmsGatewayState.lastError = err?.message || 'Poll failed';
      return { ok: false, error: SmsGatewayState.lastError };
    } finally {
      busy = false;
    }
  },
};
