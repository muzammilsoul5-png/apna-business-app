import { LocalDB } from './db/storage.js';
import { Auth } from './services/auth.js';
import { Biometric } from './services/biometric.js';
import { SyncEngine, onSyncChange, SyncState } from './services/sync.js';
import { AppUpdater } from './services/updater.js';
import { PushService } from './services/push.js';
import { InAppAds } from './services/ads.js';
import { Preferences } from './services/preferences.js';
import { VoiceEntry } from './services/voiceEntry.js';
import { SmsGateway } from './services/smsGateway.js';
import { Branding } from './services/branding.js';
import { renderLoginView, renderPinLock } from './ui/loginView.js';
import {
  renderDashboard,
  renderClasses,
  renderStudents,
  renderAttendance,
  renderFees,
  renderSync,
} from './ui/schoolViews.js';
import {
  renderBusinessDashboard,
  renderPos,
  renderStock,
  renderKhata,
  renderSalesHistory,
} from './ui/businessViews.js';
import {
  renderExpensesAndCashbook,
  renderReportsView,
  renderSettingsView,
} from './ui/settingsAndFinanceViews.js';
import {
  renderHealthcareView,
  renderServicesView,
  renderFoodView,
  renderHospitalityView,
} from './ui/industryViews.js';
import { esc } from './ui/helpers.js';

const root = document.getElementById('app');

function getNavItems(template) {
  const shared = [
    { id: 'expenses', label: Preferences.t('expenses'), short: Preferences.t('short_expenses') },
    { id: 'reports', label: Preferences.t('reports'), short: Preferences.t('short_reports') },
    { id: 'sync', label: Preferences.t('sync'), short: Preferences.t('short_sync') },
    { id: 'settings', label: Preferences.t('settings'), short: Preferences.t('short_settings') },
  ];

  if (template === 'education') {
    return [
      { id: 'dashboard', label: Preferences.t('dashboard'), short: Preferences.t('short_dashboard') },
      { id: 'classes', label: Preferences.t('classes'), short: Preferences.t('short_classes') },
      { id: 'students', label: Preferences.t('students'), short: Preferences.t('short_students') },
      { id: 'attendance', label: Preferences.t('attendance'), short: Preferences.t('short_attendance') },
      { id: 'fees', label: Preferences.t('fees'), short: Preferences.t('short_fees') },
      ...shared,
    ];
  }
  if (template === 'healthcare') {
    return [
      { id: 'healthcare', label: Preferences.t('healthcare'), short: Preferences.t('short_healthcare') },
      ...shared,
    ];
  }
  if (template === 'services') {
    return [
      { id: 'services', label: Preferences.t('services'), short: Preferences.t('short_services') },
      { id: 'khata', label: Preferences.t('khata'), short: Preferences.t('short_khata') },
      ...shared,
    ];
  }
  if (template === 'food') {
    return [
      { id: 'food', label: Preferences.t('food'), short: Preferences.t('short_food') },
      ...shared,
    ];
  }
  if (template === 'hospitality') {
    return [
      { id: 'hospitality', label: Preferences.t('hospitality'), short: Preferences.t('short_hospitality') },
      ...shared,
    ];
  }
  return [
    { id: 'dashboard', label: Preferences.t('dashboard'), short: Preferences.t('short_dashboard') },
    { id: 'pos', label: Preferences.t('pos'), short: Preferences.t('short_pos') },
    { id: 'stock', label: Preferences.t('stock'), short: Preferences.t('short_stock') },
    { id: 'khata', label: Preferences.t('khata'), short: Preferences.t('short_khata') },
    { id: 'sales', label: Preferences.t('sales'), short: Preferences.t('short_sales') },
    ...shared,
  ];
}

const appState = {
  tab: 'dashboard',
  pinUnlocked: false,
  stuSearch: '',
  stuClass: '',
  editingStudentId: null,
  attDate: '',
  attClass: '',
  feeMonth: '',
  feeStatus: 'all',
  posSearch: '',
  posPartyId: '',
  posDiscount: 0,
  posPaid: null,
  cart: [],
};

function updateStatusPill() {
  const pill = document.getElementById('live-sync-pill');
  if (!pill) return;
  if (SyncState.syncing) {
    pill.className = 'pill pill-info';
    pill.innerHTML = `<span class="dot"></span> Syncing…`;
  } else if (SyncState.serverOnline) {
    pill.className = 'pill pill-ok';
    pill.innerHTML = `<span class="dot"></span> Online${SyncState.pendingCount ? ` (${SyncState.pendingCount} pending)` : ' • Synced'}`;
  } else {
    pill.className = 'pill pill-off';
    pill.innerHTML = `<span class="dot"></span> Offline${SyncState.pendingCount ? ` (${SyncState.pendingCount} pending)` : ' Mode'}`;
  }
}

async function renderAppShell() {
  const ws = await Auth.getActiveWorkspace();
  const session = await Auth.getSession();
  if (!ws || !session) {
    return renderLoginView(root, () => {
      appState.pinUnlocked = true;
      renderAppShell();
    });
  }

  const isSchool = ws.template === 'education';
  const navItems = getNavItems(ws.template);
  if (!navItems.some((n) => n.id === appState.tab)) {
    appState.tab = navItems[0].id;
  }

  await SyncEngine.refreshCounts(ws.workspace_id);
  const branding = await Branding.get(ws);
  Branding.applyThemeAccent(branding);
  Branding.maybeShowBrandedSplash(branding);
  Branding.pullFromServer(ws);

  const brandInitials = String(branding.brand_name || ws.name || 'AS')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0] || '')
    .join('')
    .toUpperCase();
  const sidebarLogoHtml = branding.can_custom_brand && branding.brand_logo_url
    ? `<img src="${esc(branding.brand_logo_url)}" alt="" style="width:36px;height:36px;border-radius:10px;object-fit:cover;background:#fff;flex-shrink:0;" />`
    : `<div class="brand-badge" style="width:36px;height:36px;font-size:14px;flex-shrink:0;">${esc(brandInitials || 'AS')}</div>`;
  const mobileTopLogoHtml = branding.can_custom_brand && branding.brand_logo_url
    ? `<img src="${esc(branding.brand_logo_url)}" alt="" style="width:26px;height:26px;border-radius:7px;object-fit:cover;background:#fff;flex-shrink:0;" />`
    : '';
  const displayBrandName = branding.can_custom_brand && branding.brand_name ? branding.brand_name : ws.name;

  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="sidebar-brand">
          ${sidebarLogoHtml}
          <div style="min-width:0;">
            <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(displayBrandName)}</strong>
            <small>${esc(ws.role || 'owner')} &bull; ${isSchool ? 'School App' : 'POS & Khata'}${branding.can_custom_brand ? ' &bull; PRO' : ''}</small>
          </div>
        </div>
        ${navItems.map(
          (item) => `
          <button type="button" class="nav-item ${appState.tab === item.id ? 'active' : ''}" data-tab="${item.id}">
            <span>${esc(item.label)}</span>
            ${item.id === 'sync' && SyncState.pendingCount > 0 ? `<span class="pill pill-off" style="padding:2px 7px;">${SyncState.pendingCount}</span>` : ''}
          </button>`
        ).join('')}
        <div class="sidebar-footer">
          <div>${esc(session.user?.name || '')}</div>
          <div style="font-size:11px;opacity:0.8;font-weight:700;">Version: v${esc(AppUpdater.getCurrentVersion())}</div>
          <div style="font-size:11px;opacity:0.7;">DB: ${esc(LocalDB.driver())}</div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title" style="display:flex;align-items:center;gap:8px;min-width:0;">
            ${mobileTopLogoHtml}
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(navItems.find((n) => n.id === appState.tab)?.label || displayBrandName)}</span>
            <span class="pill" style="font-size:10px;padding:2px 7px;background:rgba(15,118,110,0.12);color:var(--primary,#0f766e);font-weight:800;flex-shrink:0;">v${esc(AppUpdater.getCurrentVersion())}</span>
          </div>
          <div class="topbar-right">
            <button type="button" id="top-voice-btn" class="btn btn-primary btn-sm" title="AI Urdu Voice Entry / بول کر انٹری کریں">🎤</button>
            <button type="button" id="top-lang-btn" class="btn btn-outline btn-sm" title="Switch Urdu / English">${Preferences.getLang() === 'ur' ? 'EN' : 'اردو'}</button>
            <button type="button" id="top-theme-btn" class="btn btn-outline btn-sm" title="Toggle Dark / Light Mode">${Preferences.getTheme() === 'dark' ? '☀️' : '🌙'}</button>
            <button type="button" id="top-update-pill" class="btn btn-sm" style="display:none;background:#0f766e;color:#ffffff;border:none;font-weight:700;">⬆️ Update</button>
            <span id="live-sync-pill" class="pill pill-off"><span class="dot"></span> Checking…</span>
            ${
              !ws.is_demo
                ? `<button type="button" id="top-sync-btn" class="btn btn-outline btn-sm">${esc(Preferences.t('sync_btn'))}</button>`
                : `<span class="pill pill-info">${esc(Preferences.t('demo_mode'))}</span>`
            }
          </div>
        </header>
        <main class="content" id="view-body"></main>
      </div>
    </div>

    <nav class="bottom-nav">
      ${navItems.map(
        (item) => `<button type="button" class="${appState.tab === item.id ? 'active' : ''}" data-tab="${item.id}">
          <span>${esc(item.short)}</span>
        </button>`
      ).join('')}
    </nav>
  `;

  updateStatusPill();

  const updatePill = root.querySelector('#top-update-pill');
  const currentUpdate = AppUpdater.getLatestUpdateInfo();
  if (updatePill && currentUpdate?.update_available) {
    updatePill.style.display = 'inline-flex';
    updatePill.textContent = `⬆️ v${AppUpdater.getCurrentVersion()} → v${currentUpdate.latest_version}`;
    updatePill.addEventListener('click', () => AppUpdater.showModal(currentUpdate));
  }

  root.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.tab = btn.dataset.tab;
      renderAppShell();
    });
  });

  root.querySelector('#top-voice-btn')?.addEventListener('click', () => {
    VoiceEntry.openModal(ws, () => renderAppShell());
  });

  root.querySelector('#top-lang-btn')?.addEventListener('click', async () => {
    await Preferences.toggleLang();
    renderAppShell();
  });

  root.querySelector('#top-theme-btn')?.addEventListener('click', async () => {
    await Preferences.toggleTheme();
    renderAppShell();
  });

  root.querySelector('#top-sync-btn')?.addEventListener('click', async () => {
    await SyncEngine.syncNow();
    renderAppShell();
  });

  const body = root.querySelector('#view-body');
  const navigate = (tab, opts = {}) => {
    appState.tab = tab;
    if (opts.feeStatus) appState.feeStatus = opts.feeStatus;
    if (opts.attDate) appState.attDate = opts.attDate;
    if (opts.clearStudentFilters) {
      appState.stuSearch = '';
      appState.stuClass = '';
    }
    renderAppShell();
  };
  const rerender = () => renderAppShell();

  const onLogout = () => {
    appState.pinUnlocked = false;
    renderAppShell();
  };

  if (appState.tab === 'sync') await renderSync(body, ws, rerender, onLogout);
  else if (appState.tab === 'settings') await renderSettingsView(body, ws, rerender, onLogout);
  else if (appState.tab === 'expenses') await renderExpensesAndCashbook(body, ws, rerender);
  else if (appState.tab === 'reports') await renderReportsView(body, ws);
  else if (appState.tab === 'healthcare') await renderHealthcareView(body, ws, rerender);
  else if (appState.tab === 'services') await renderServicesView(body, ws, rerender);
  else if (appState.tab === 'food') await renderFoodView(body, ws, rerender);
  else if (appState.tab === 'hospitality') await renderHospitalityView(body, ws, rerender);
  else if (isSchool) {
    if (appState.tab === 'dashboard') await renderDashboard(body, ws, navigate);
    else if (appState.tab === 'classes') await renderClasses(body, ws, rerender);
    else if (appState.tab === 'students') await renderStudents(body, ws, rerender, appState);
    else if (appState.tab === 'attendance') await renderAttendance(body, ws, rerender, appState);
    else if (appState.tab === 'fees') await renderFees(body, ws, rerender, appState);
  } else {
    if (appState.tab === 'dashboard') await renderBusinessDashboard(body, ws, navigate);
    else if (appState.tab === 'pos') await renderPos(body, ws, rerender, appState);
    else if (appState.tab === 'stock') await renderStock(body, ws, rerender);
    else if (appState.tab === 'khata') await renderKhata(body, ws, rerender);
    else if (appState.tab === 'sales') await renderSalesHistory(body, ws);
  }

  // Phase 1: Non-intrusive Sponsored Banner on Dashboard & Reports tabs (cached offline)
  if (['dashboard', 'reports'].includes(appState.tab)) {
    InAppAds.mountBanner(body, ws);
  }
}

async function boot() {
  try {
    await LocalDB.init();
    await Preferences.init();
    onSyncChange(() => updateStatusPill());
    SyncEngine.sendDevicePing('open');
    AppUpdater.onUpdateAvailable((info) => {
      const pill = document.getElementById('top-update-pill');
      if (pill && info?.update_available) {
        pill.style.display = 'inline-flex';
        pill.textContent = `⬆️ v${AppUpdater.getCurrentVersion()} → v${info.latest_version}`;
        pill.onclick = () => AppUpdater.showModal(info);
      }
    });
    setTimeout(() => {
      AppUpdater.check({ manual: false });
      PushService.init();
      SmsGateway.init();
      InAppAds.loadFromCache().then(() => InAppAds.refresh());
    }, 2000);

    const session = await Auth.getSession();
    const active = await Auth.getActiveWorkspace();

    if (session && active) {
      if (!active.is_demo) {
        SyncEngine.startAutoSync(30000);
        SmsGateway.isEnabled().then((on) => {
          if (on) SmsGateway.start();
        });
      }
      const [hasPin, bioEnabled, bioAvailable] = await Promise.all([
        Auth.hasOfflinePin(),
        Auth.isBiometricEnabled(),
        Biometric.isAvailable(),
      ]);
      const shouldLock = hasPin || (bioEnabled && bioAvailable);
      let skipLockAfterOta = false;
      try {
        const otaAt = Number(localStorage.getItem('bm_ota_skip_lock_once') || 0);
        if (otaAt > 0) {
          localStorage.removeItem('bm_ota_skip_lock_once');
          skipLockAfterOta = Date.now() - otaAt < 60000;
        }
      } catch {}
      if (skipLockAfterOta) {
        appState.pinUnlocked = true;
      }
      if (shouldLock && !appState.pinUnlocked) {
        return renderPinLock(root, () => {
          appState.pinUnlocked = true;
          renderAppShell();
        });
      }
      return renderAppShell();
    }

    renderLoginView(root, () => {
      appState.pinUnlocked = true;
      SyncEngine.startAutoSync(30000);
      renderAppShell();
    });
  } catch (err) {
    root.innerHTML = `<div class="boot-screen"><div class="alert alert-err">Boot error: ${esc(err.message)}</div></div>`;
  }
}

boot();
