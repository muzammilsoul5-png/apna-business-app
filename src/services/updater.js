import { Api } from './api.js';
import { detectPlatform } from './auth.js';
import { Ota } from './ota.js';
import { LocalDB } from '../db/storage.js';
import { APP_VERSION } from '../config/version.js';
import { esc, showToast } from '../ui/helpers.js';

const SNOOZE_MS = 6 * 60 * 60 * 1000; // 6 hours snooze when user clicks "Later"
const MODAL_ID = 'apna-update-modal-overlay';
const APPLIED_OTA_KEY = 'bm_ota_applied_version';
const SKIP_LOCK_ONCE_KEY = 'bm_ota_skip_lock_once';

let latestUpdateInfo = null;
const updateListeners = new Set();

function compareSemver(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function getEffectiveVersion() {
  try {
    const applied = localStorage.getItem(APPLIED_OTA_KEY);
    if (applied && compareSemver(applied, APP_VERSION) > 0) {
      return applied;
    }
  } catch {}
  return APP_VERSION;
}

function notifyListeners() {
  for (const fn of updateListeners) {
    try {
      fn(latestUpdateInfo);
    } catch {}
  }
}

export const AppUpdater = {
  getCurrentVersion() {
    return getEffectiveVersion();
  },

  getLatestUpdateInfo() {
    return latestUpdateInfo;
  },

  onUpdateAvailable(fn) {
    updateListeners.add(fn);
    if (latestUpdateInfo?.update_available) {
      fn(latestUpdateInfo);
    }
    return () => updateListeners.delete(fn);
  },

  async check({ manual = false } = {}) {
    const platform = detectPlatform();
    const currentVersion = getEffectiveVersion();
    try {
      const info = await Api.checkAppVersion(currentVersion, platform);
      latestUpdateInfo = info;
      notifyListeners();

      if (!info?.update_available) {
        if (manual) {
          showToast(`You are on the latest version (v${currentVersion})! / آپ کی ایپ اپ ڈیٹ ہے`);
        }
        return info;
      }

      if (!manual && !info.force_update) {
        const snooze = await LocalDB.getMeta('update_snooze', null);
        if (
          snooze &&
          snooze.version === info.latest_version &&
          Date.now() - Number(snooze.at || 0) < SNOOZE_MS
        ) {
          return info;
        }
      }

      this.showModal(info);
      return info;
    } catch {
      if (manual) {
        showToast('Could not check updates (offline). / انٹرنیٹ چیک کریں');
      }
      return null;
    }
  },

  showModal(info = latestUpdateInfo) {
    if (!info?.update_available) return;
    const existing = document.getElementById(MODAL_ID);
    if (existing) existing.remove();

    const platform = detectPlatform();
    const isAndroid = platform === 'android';
    const canInstantOta = Ota.isSupported() && !!info.ota_available && !!info.ota_url;
    const sizeText = canInstantOta
      ? info.ota_size_kb
        ? ` (~${info.ota_size_kb} KB)`
        : ' (Fast)'
      : info.file_size_mb
        ? ` (${info.file_size_mb} MB)`
        : '';
    const downloadUrl = info.download_url || info.download_page_url || 'https://apnasahiwal.com/download-app';
    const isForced = !!info.force_update;

    const overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:99999',
      'background:rgba(15,23,42,0.72)',
      'backdrop-filter:blur(4px)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
    ].join(';');

    overlay.innerHTML = `
      <div style="width:100%;max-width:440px;background:#ffffff;color:#0f172a;border-radius:18px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.35);font-family:inherit;">
        <div style="background:linear-gradient(135deg,#0f766e,#0d9488);padding:20px 22px;color:#ffffff;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <span style="font-size:11px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;background:rgba(255,255,255,0.18);padding:4px 10px;border-radius:999px;">
              ${canInstantOta ? '⚡ Instant App Update' : '🚀 App Update'}
            </span>
            <span style="font-size:12px;font-weight:700;opacity:0.95;">
              v${esc(APP_VERSION)} → v${esc(info.latest_version)}
            </span>
          </div>
          <h3 style="margin:12px 0 0;font-size:18px;font-weight:800;line-height:1.3;">
            ${esc(info.release_title || 'New Update Available / نئی اپ ڈیٹ دستیاب ہے')}
          </h3>
        </div>

        <div style="padding:20px 22px;">
          ${
            info.release_notes
              ? `<div style="font-size:13px;line-height:1.6;color:#334155;margin-bottom:10px;">${esc(info.release_notes)}</div>`
              : ''
          }
          ${
            info.release_notes_ur
              ? `<div dir="rtl" style="font-size:13px;line-height:1.8;color:#334155;text-align:right;margin-bottom:14px;padding:10px 12px;background:#f0fdfa;border-radius:10px;border:1px solid #ccfbf1;">${esc(info.release_notes_ur)}</div>`
              : ''
          }

          <div style="font-size:12px;color:#0f766e;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin-bottom:16px;line-height:1.5;">
            ✓ <strong>Your saved offline data stays 100% safe.</strong><br/>
            <span dir="rtl" style="display:block;text-align:right;margin-top:2px;">آپ کا محفوظ آف لائن ڈیٹا بالکل محفوظ رہے گا۔</span>
          </div>

          <div id="apna-ota-status" style="display:none;margin-bottom:12px;font-size:12px;font-weight:700;color:#0f766e;text-align:center;"></div>

          ${
            canInstantOta
              ? `<button type="button" id="apna-ota-apply-btn"
                   style="display:block;width:100%;text-align:center;padding:13px 16px;border-radius:12px;border:none;font-weight:800;font-size:14px;background:linear-gradient(135deg,#0f766e,#0d9488);color:#ffffff;cursor:pointer;">
                   ⚡ Update Now Inside App${esc(sizeText)} / ابھی اپ ڈیٹ کریں
                 </button>
                 <a href="${esc(downloadUrl)}" target="_blank" rel="noopener" id="apna-update-fallback-link"
                   style="display:none;margin-top:10px;width:100%;text-align:center;text-decoration:none;padding:11px 14px;border-radius:10px;font-weight:700;font-size:13px;background:#f1f5f9;color:#0f172a;box-sizing:border-box;">
                   ⬇️ Download Full APK Instead
                 </a>`
              : `<a href="${esc(downloadUrl)}" target="_blank" rel="noopener" id="apna-update-download-btn"
                   style="display:block;width:100%;text-align:center;text-decoration:none;padding:13px 16px;border-radius:12px;font-weight:800;font-size:14px;background:linear-gradient(135deg,#0f766e,#0d9488);color:#ffffff;box-sizing:border-box;">
                   ⬇️ ${isAndroid ? 'Download & Update APK' : 'Download & Update Installer'}${esc(sizeText)} / ابھی اپ ڈیٹ کریں
                 </a>`
          }

          ${
            !isForced
              ? `<button type="button" id="apna-update-later-btn"
                   style="margin-top:10px;width:100%;padding:10px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#ffffff;color:#475569;font-weight:700;font-size:13px;cursor:pointer;">
                   Later / بعد میں یاد دلائیں
                 </button>`
              : `<div style="margin-top:10px;text-align:center;font-size:11px;color:#dc2626;font-weight:700;">
                   This update is required to continue syncing safely. / یہ لازمی اپ ڈیٹ ہے۔
                 </div>`
          }
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    overlay.querySelector('#apna-ota-apply-btn')?.addEventListener('click', async () => {
      const btn = overlay.querySelector('#apna-ota-apply-btn');
      const status = overlay.querySelector('#apna-ota-status');
      const fallback = overlay.querySelector('#apna-update-fallback-link');
      btn.disabled = true;
      btn.textContent = 'Updating… / اپ ڈیٹ ہو رہی ہے...';
      status.style.display = 'block';
      status.style.color = '#0f766e';
      status.textContent = 'Downloading latest files (2–3 sec)… / نئی فائلیں ڈاؤن لوڈ ہو رہی ہیں...';

      try {
        try {
          if (info.latest_version) {
            localStorage.setItem(APPLIED_OTA_KEY, String(info.latest_version));
          }
          localStorage.setItem(SKIP_LOCK_ONCE_KEY, String(Date.now()));
        } catch {}
        await Ota.applyUpdate(info.ota_url, info.latest_version);
        status.textContent = 'Update complete! Reloading… / اپ ڈیٹ مکمل ہو گئی!';
      } catch (err) {
        try {
          localStorage.removeItem(APPLIED_OTA_KEY);
          localStorage.removeItem(SKIP_LOCK_ONCE_KEY);
        } catch {}
        status.style.color = '#dc2626';
        status.textContent = `Instant update failed: ${err?.message || 'Network error'}. You can download the APK below.`;
        btn.disabled = false;
        btn.textContent = '⚡ Retry Instant Update / دوبارہ کوشش کریں';
        if (fallback) fallback.style.display = 'block';
      }
    });

    overlay.querySelector('#apna-update-later-btn')?.addEventListener('click', async () => {
      await LocalDB.setMeta('update_snooze', {
        version: info.latest_version,
        at: Date.now(),
      });
      overlay.remove();
    });
  },
};
