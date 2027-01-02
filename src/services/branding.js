import { LocalDB } from '../db/storage.js';
import { Api, getServerUrl } from './api.js';
import { Auth } from './auth.js';

const BRAND_KEY_PREFIX = 'branding_ws_';
const SPLASH_SHOWN_KEY = 'bm_brand_splash_shown';
const DEFAULT_COLOR = '#0f766e';

function metaKey(wsId) {
  return `${BRAND_KEY_PREFIX}${wsId}`;
}

export function isWorkspacePro(ws) {
  if (!ws) return false;
  if (ws.can_custom_brand === true || ws.is_pro === true) return true;
  if (ws.branding?.can_custom_brand === true) return true;
  const plan = String(ws.plan_label || ws.branding?.plan_label || 'FREE').toUpperCase();
  return plan !== '' && plan !== 'FREE';
}

export function isValidHex(color) {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || '').trim());
}

/**
 * Resize & compress an uploaded image File into an offline-safe Base64 Data URL
 * (max 256x256, crisp PNG/WebP) so custom logos render instantaneously with zero internet.
 */
export function compressLogoToDataUrl(file, maxSize = 256) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Image is too large. Please pick a logo under 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image data.'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const outType = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        resolve(canvas.toDataURL(outType, 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export const Branding = {
  async get(ws) {
    const fallbackName = ws?.name || 'Apna Business';
    if (!ws) {
      return {
        can_custom_brand: false,
        is_whitelabel_enabled: false,
        brand_name: fallbackName,
        brand_color: DEFAULT_COLOR,
        brand_logo_url: null,
        brand_logo_data_url: null,
        plan_label: 'FREE',
      };
    }

    const cached = (await LocalDB.getMeta(metaKey(ws.workspace_id), null)) || {};
    const remote = ws.branding || {};
    const canBrand = isWorkspacePro(ws) || Boolean(cached.can_custom_brand);
    const brandName = String(cached.brand_name || remote.brand_name || fallbackName).trim() || fallbackName;
    const rawColor = String(cached.brand_color || remote.brand_color || DEFAULT_COLOR).trim();
    const brandColor = isValidHex(rawColor) ? rawColor : DEFAULT_COLOR;
    const logoDataUrl = cached.brand_logo_data_url || null;
    const logoUrl = logoDataUrl || cached.brand_logo_url || remote.brand_logo_url || null;

    return {
      can_custom_brand: canBrand,
      is_whitelabel_enabled: canBrand && (Boolean(logoUrl) || brandName !== fallbackName || brandColor !== DEFAULT_COLOR),
      brand_name: brandName,
      brand_color: brandColor,
      brand_logo_url: logoUrl,
      brand_logo_data_url: logoDataUrl,
      plan_label: String(ws.plan_label || remote.plan_label || (canBrand ? 'PRO' : 'FREE')).toUpperCase(),
    };
  },

  /** Apply workspace accent color live onto CSS custom property `--primary`. */
  applyThemeAccent(branding) {
    try {
      const root = document.documentElement;
      if (branding?.can_custom_brand && isValidHex(branding.brand_color)) {
        root.style.setProperty('--primary', branding.brand_color);
      } else {
        root.style.setProperty('--primary', DEFAULT_COLOR);
      }
    } catch {
      // ignore
    }
  },

  /** Save branding locally (offline-first) and optionally push to server if online. */
  async saveLocalAndSync(ws, { brandName, brandColor, logoDataUrl, logoFile, removeLogo = false }) {
    const cleanName = String(brandName || '').trim() || ws.name;
    const cleanColor = isValidHex(brandColor) ? brandColor.toLowerCase() : DEFAULT_COLOR;
    const prev = (await LocalDB.getMeta(metaKey(ws.workspace_id), null)) || {};

    const next = {
      ...prev,
      can_custom_brand: isWorkspacePro(ws) || Boolean(prev.can_custom_brand),
      brand_name: cleanName,
      brand_color: cleanColor,
      brand_logo_data_url: removeLogo ? null : (logoDataUrl !== undefined ? logoDataUrl : prev.brand_logo_data_url || null),
      brand_logo_url: removeLogo ? null : (logoDataUrl ? logoDataUrl : prev.brand_logo_url || null),
      updated_at: new Date().toISOString(),
    };

    await LocalDB.setMeta(metaKey(ws.workspace_id), next);
    this.applyThemeAccent(next);

    // Best-effort online sync when authenticated and not demo
    let synced = false;
    let syncMessage = 'Saved locally (offline-ready).';
    if (!ws.is_demo) {
      try {
        const session = await Auth.getSession();
        if (session?.token && ws.business_id) {
          const fd = new FormData();
          fd.append('brand_name', cleanName);
          fd.append('brand_color', cleanColor);
          if (removeLogo) fd.append('remove_logo', '1');
          if (logoFile) fd.append('logo', logoFile);

          const res = await Api.saveBranding(session.token, ws.business_id, fd);
          if (res?.branding) {
            next.can_custom_brand = Boolean(res.branding.can_custom_brand);
            next.brand_logo_url = next.brand_logo_data_url || res.branding.brand_logo_url || null;
            next.plan_label = res.branding.plan_label || next.plan_label;
            await LocalDB.setMeta(metaKey(ws.workspace_id), next);
            synced = true;
            syncMessage = 'Branding saved & synced to cloud!';
          }
        }
      } catch (err) {
        if (err?.payload?.upgrade_required) {
          throw err;
        }
        syncMessage = 'Saved on device. Will sync when online.';
      }
    }

    return { branding: next, synced, message: syncMessage };
  },

  /** Fetch latest branding metadata from server and cache locally (non-blocking). */
  async pullFromServer(ws) {
    if (!ws || ws.is_demo || !ws.business_id) return null;
    try {
      const session = await Auth.getSession();
      if (!session?.token) return null;
      const res = await Api.getBranding(session.token, ws.business_id);
      if (res?.branding) {
        const prev = (await LocalDB.getMeta(metaKey(ws.workspace_id), null)) || {};
        const merged = {
          ...prev,
          can_custom_brand: Boolean(res.branding.can_custom_brand),
          brand_name: res.branding.brand_name || prev.brand_name || ws.name,
          brand_color: res.branding.brand_color || prev.brand_color || DEFAULT_COLOR,
          brand_logo_url: prev.brand_logo_data_url || res.branding.brand_logo_url || null,
          plan_label: res.branding.plan_label || prev.plan_label || 'FREE',
        };
        await LocalDB.setMeta(metaKey(ws.workspace_id), merged);
        this.applyThemeAccent(merged);
        return merged;
      }
    } catch {
      // Offline — silently use cached branding
    }
    return null;
  },

  /** Build the Upgrade URL for Free users to unlock Pro White-Label Branding. */
  async getUpgradeUrl() {
    const base = await getServerUrl();
    return `${base}/pricing`;
  },

  /** Show a crisp 1-second branded splash overlay once per app launch for Pro businesses. */
  maybeShowBrandedSplash(branding) {
    if (!branding?.can_custom_brand || !branding?.is_whitelabel_enabled) return;
    try {
      if (sessionStorage.getItem(SPLASH_SHOWN_KEY)) return;
      sessionStorage.setItem(SPLASH_SHOWN_KEY, '1');
    } catch {
      return;
    }

    const color = isValidHex(branding.brand_color) ? branding.brand_color : DEFAULT_COLOR;
    const initials = String(branding.brand_name || 'AB')
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0] || '')
      .join('')
      .toUpperCase();

    const el = document.createElement('div');
    el.id = 'bm-branded-splash';
    el.style.cssText = `
      position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;
      align-items:center;justify-content:center;gap:14px;
      background:linear-gradient(145deg,#0f172a 0%,${color} 100%);
      color:#fff;transition:opacity 0.28s ease;padding:24px;text-align:center;
    `;
    const logoHtml = branding.brand_logo_url
      ? `<img src="${branding.brand_logo_url}" alt="" style="width:86px;height:86px;border-radius:22px;object-fit:cover;background:#fff;box-shadow:0 16px 40px rgba(0,0,0,0.35);" />`
      : `<div style="width:86px;height:86px;border-radius:22px;background:rgba(255,255,255,0.18);display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:900;">${initials}</div>`;
    el.innerHTML = `${logoHtml}<div style="font-size:22px;font-weight:900;letter-spacing:-0.3px;"></div>`;
    el.lastElementChild.textContent = branding.brand_name;

    document.body.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 300);
    }, 950);
  },
};
