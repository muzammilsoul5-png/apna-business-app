import { LocalDB } from '../db/storage.js';

export const DEFAULT_SERVER_URL = 'https://apnasahiwal.com';

export async function getServerUrl() {
  const saved = await LocalDB.getMeta('server_url', DEFAULT_SERVER_URL);
  return String(saved || DEFAULT_SERVER_URL).replace(/\/+$/, '');
}

export async function setServerUrl(url) {
  const clean = String(url || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  await LocalDB.setMeta('server_url', clean || DEFAULT_SERVER_URL);
  return clean || DEFAULT_SERVER_URL;
}

async function request(path, { method = 'GET', token = null, body = null, timeoutMs = 10000, isForm = false } = {}) {
  const base = await getServerUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !isForm) headers['Content-Type'] = 'application/json';

  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const err = new Error(json?.message || `Server error (${res.status})`);
      err.status = res.status;
      err.payload = json;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export const Api = {
  health() {
    return request('/api/v1/health', { timeoutMs: 5000 });
  },

  checkAppVersion(version, platform) {
    const v = encodeURIComponent(version || '1.0.0');
    const p = encodeURIComponent(platform || 'web');
    return request(`/api/v1/bm/app-version?version=${v}&platform=${p}`, { timeoutMs: 8000 });
  },

  devicePing(token, payload) {
    return request('/api/v1/bm/device-ping', {
      method: 'POST',
      token,
      body: payload,
      timeoutMs: 6000,
    });
  },

  getInAppAds(token, { template = 'all', platform = 'web', workspaceId = 0 } = {}) {
    const q = new URLSearchParams({
      template: template || 'all',
      platform: platform || 'web',
      workspace_id: String(workspaceId || 0),
    }).toString();
    return request(`/api/v1/bm/ads?${q}`, { token, timeoutMs: 8000 });
  },

  trackInAppAd(adId, event = 'view') {
    return request(`/api/v1/bm/ads/${adId}/track`, {
      method: 'POST',
      body: { event },
      timeoutMs: 5000,
    });
  },

  getLocalSuppliers(query = '', limit = 8) {
    const q = new URLSearchParams({ q: String(query || ''), limit: String(limit) }).toString();
    return request(`/api/v1/bm/suppliers?${q}`, { timeoutMs: 8000 });
  },

  smsGatewayPull(token, businessId, deviceId) {
    const q = encodeURIComponent(deviceId || 'office-phone');
    return request(`/api/v1/bm/${businessId}/sms-gateway/pull?device_id=${q}`, { token, timeoutMs: 8000 });
  },

  smsGatewayReportStatus(token, businessId, smsId, status, error = null) {
    return request(`/api/v1/bm/${businessId}/sms-gateway/${smsId}/status`, {
      method: 'POST',
      token,
      body: { status, error },
      timeoutMs: 8000,
    });
  },

  getBranding(token, businessId) {
    return request(`/api/v1/bm/${businessId}/branding`, { token, timeoutMs: 8000 });
  },

  saveBranding(token, businessId, formData) {
    return request(`/api/v1/bm/${businessId}/branding`, {
      method: 'POST',
      token,
      body: formData,
      isForm: true,
      timeoutMs: 20000,
    });
  },

  login(email, password, deviceName) {
    return request('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password, device_name: deviceName },
      timeoutMs: 12000,
    });
  },

  sendOtp(email, purpose = 'reset_password') {
    return request('/api/v1/auth/otp/send', {
      method: 'POST',
      body: { email, purpose },
      timeoutMs: 15000,
    });
  },

  resetPasswordWithOtp(email, otp, password, deviceName) {
    return request('/api/v1/auth/otp/reset-password', {
      method: 'POST',
      body: { email, otp, password, device_name: deviceName },
      timeoutMs: 15000,
    });
  },

  verifyOtp(email, otp) {
    return request('/api/v1/auth/otp/verify', {
      method: 'POST',
      body: { email, otp },
      timeoutMs: 15000,
    });
  },

  workspaces(token) {
    return request('/api/v1/bm/workspaces', { token });
  },

  schoolBootstrap(token, businessId) {
    return request(`/api/v1/bm/${businessId}/school/bootstrap`, { token, timeoutMs: 25000 });
  },

  schoolPull(token, businessId, since) {
    const q = encodeURIComponent(since);
    return request(`/api/v1/bm/${businessId}/school/pull?since=${q}`, { token, timeoutMs: 20000 });
  },

  schoolPush(token, businessId, deviceId, operations) {
    return request(`/api/v1/bm/${businessId}/school/push`, {
      method: 'POST',
      token,
      body: { device_id: deviceId, operations },
      timeoutMs: 25000,
    });
  },

  posBootstrap(token, businessId) {
    return request(`/api/v1/bm/${businessId}/pos/bootstrap`, { token, timeoutMs: 25000 });
  },

  posPull(token, businessId, since) {
    const q = encodeURIComponent(since);
    return request(`/api/v1/bm/${businessId}/pos/pull?since=${q}`, { token, timeoutMs: 20000 });
  },

  posPush(token, businessId, deviceId, operations) {
    return request(`/api/v1/bm/${businessId}/pos/push`, {
      method: 'POST',
      token,
      body: { device_id: deviceId, operations },
      timeoutMs: 25000,
    });
  },

  uploadBackup(token, businessId, formData) {
    return request(`/api/v1/bm/${businessId}/backups`, {
      method: 'POST',
      token,
      body: formData,
      isForm: true,
      timeoutMs: 60000,
    });
  },

  listBackups(token, businessId) {
    return request(`/api/v1/bm/${businessId}/backups`, { token });
  },

  smsGatewayPull(token, businessId, deviceId) {
    const d = encodeURIComponent(deviceId || 'office-phone');
    return request(`/api/v1/bm/${businessId}/sms-gateway/pull?device_id=${d}`, {
      token,
      timeoutMs: 12000,
    });
  },

  smsGatewayStatus(token, businessId, smsId, status, error = null) {
    return request(`/api/v1/bm/${businessId}/sms-gateway/${smsId}/status`, {
      method: 'POST',
      token,
      body: { status, error },
      timeoutMs: 12000,
    });
  },
};
