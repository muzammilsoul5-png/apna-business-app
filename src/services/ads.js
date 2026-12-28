import { Capacitor } from '@capacitor/core';
import { LocalDB } from '../db/storage.js';
import { Api } from './api.js';
import { Auth } from './auth.js';
import { esc } from '../ui/helpers.js';

const CACHE_KEY = 'in_app_ads_cache';
const viewedInSession = new Set();
const dismissedInSession = new Set();
let cachedAds = [];
let rotationIndex = 0;

function detectPlatform() {
  try {
    if (window.apnaDesktop) return 'windows';
    if (Capacitor.isNativePlatform()) return Capacitor.getPlatform() || 'android';
  } catch {
    // ignore
  }
  return 'web';
}

export const InAppAds = {
  async loadFromCache() {
    try {
      const saved = await LocalDB.getMeta(CACHE_KEY, []);
      if (Array.isArray(saved)) {
        cachedAds = saved;
      }
    } catch {
      cachedAds = [];
    }
    return cachedAds;
  },

  async refresh(ws = null) {
    try {
      const session = await Auth.getSession();
      const activeWs = ws || (await Auth.getActiveWorkspace());
      const res = await Api.getInAppAds(session?.token || null, {
        template: activeWs?.template || 'all',
        platform: detectPlatform(),
        workspaceId: activeWs?.workspace_id || 0,
      });
      if (Array.isArray(res?.ads)) {
        cachedAds = res.ads;
        await LocalDB.setMeta(CACHE_KEY, cachedAds);
      }
    } catch {
      // Offline: keep using cached ads seamlessly
      if (!cachedAds.length) {
        await this.loadFromCache();
      }
    }
    return cachedAds;
  },

  getNextAd(ws = null) {
    const tpl = (ws?.template || 'all').toLowerCase();
    const eligible = cachedAds.filter((ad) => {
      if (!ad || !ad.id) return false;
      if (dismissedInSession.has(ad.id)) return false;
      const targetTpl = (ad.target_template || 'all').toLowerCase();
      if (targetTpl !== 'all' && targetTpl !== tpl) return false;
      return true;
    });
    if (!eligible.length) return null;
    const ad = eligible[rotationIndex % eligible.length];
    rotationIndex++;
    return ad;
  },

  mountBanner(container, ws = null) {
    if (!container) return;
    const ad = this.getNextAd(ws);
    if (!ad) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'in-app-ad-banner';
    wrapper.style.cssText = [
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'gap:12px',
      'flex-wrap:wrap',
      'padding:12px 14px',
      'margin-bottom:14px',
      'border-radius:14px',
      'background:linear-gradient(135deg,#fff1f7,#eef2ff)',
      'border:1px solid #fbcfe8',
      'box-shadow:0 2px 8px rgba(15,23,42,0.05)',
    ].join(';');

    wrapper.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
        ${
          ad.image_url
            ? `<img src="${esc(ad.image_url)}" alt="" style="width:54px;height:44px;object-fit:cover;border-radius:10px;border:1px solid #e2e8f0;flex-shrink:0;" onerror="this.style.display='none'" />`
            : `<div style="width:42px;height:42px;border-radius:10px;background:#db2777;color:#fff;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">📢</div>`
        }
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="padding:2px 7px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.04em;">${esc(ad.badge_text || 'Sponsored')}</span>
            <strong style="font-size:13px;color:#0f172a;line-height:1.3;">${esc(ad.title)}</strong>
          </div>
          ${ad.subtitle ? `<div style="font-size:12px;color:#475569;margin-top:2px;line-height:1.35;">${esc(ad.subtitle)}</div>` : ''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
        ${
          ad.cta_url
            ? `<a href="${esc(ad.cta_url)}" target="_blank" rel="noopener noreferrer" data-ad-cta="${ad.id}" style="padding:7px 13px;border-radius:10px;background:#db2777;color:#ffffff;font-size:12px;font-weight:800;text-decoration:none;white-space:nowrap;">${esc(ad.cta_label || 'Learn More')} →</a>`
            : ''
        }
        <button type="button" data-ad-dismiss="${ad.id}" title="Hide for now" style="width:26px;height:26px;border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#64748b;font-weight:800;cursor:pointer;line-height:1;">×</button>
      </div>
    `;

    container.prepend(wrapper);

    if (!viewedInSession.has(ad.id)) {
      viewedInSession.add(ad.id);
      Api.trackInAppAd(ad.id, 'view').catch(() => {});
    }

    wrapper.querySelector(`[data-ad-cta="${ad.id}"]`)?.addEventListener('click', () => {
      Api.trackInAppAd(ad.id, 'click').catch(() => {});
    });

    wrapper.querySelector(`[data-ad-dismiss="${ad.id}"]`)?.addEventListener('click', () => {
      dismissedInSession.add(ad.id);
      wrapper.remove();
    });
  },
};
