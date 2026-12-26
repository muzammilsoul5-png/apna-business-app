import { LocalDB } from './db/storage.js';
import { Auth } from './services/auth.js';
import { Biometric } from './services/biometric.js';
import { SyncEngine, onSyncChange, SyncState } from './services/sync.js';
import { AppUpdater } from './services/updater.js';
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
    { id: 'expenses', label: 'Cashbook & Expenses', short: 'Cash' },
    { id: 'reports', label: 'Reports', short: 'Reports' },
    { id: 'sync', label: 'Sync & Backup', short: 'Sync' },
    { id: 'settings', label: 'Settings', short: 'Settings' },
  ];

  if (template === 'education') {
    return [
      { id: 'dashboard', label: 'Dashboard', short: 'Home' },
      { id: 'classes', label: 'Classes', short: 'Classes' },
      { id: 'students', label: 'Students & Excel', short: 'Students' },
      { id: 'attendance', label: 'Attendance', short: 'Attend' },
      { id: 'fees', label: 'Fees & Challans', short: 'Fees' },
      ...shared,
    ];
  }
  if (template === 'healthcare') {
    return [
      { id: 'healthcare', label: 'OPD Tokens & Patients', short: 'OPD' },
      ...shared,
    ];
  }
  if (template === 'services') {
    return [
      { id: 'services', label: 'Job Cards & Repairs', short: 'Jobs' },
      { id: 'khata', label: 'Khata / Customers', short: 'Khata' },
      ...shared,
    ];
  }
  if (template === 'food') {
    return [
      { id: 'food', label: 'Menu & KOT Orders', short: 'KOT' },
      ...shared,
    ];
  }
  if (template === 'hospitality') {
    return [
      { id: 'hospitality', label: 'Rooms & Bookings', short: 'Rooms' },
      ...shared,
    ];
  }
  return [
    { id: 'dashboard', label: 'Dashboard', short: 'Home' },
    { id: 'pos', label: 'POS Billing', short: 'POS' },
    { id: 'stock', label: 'Stock & Excel', short: 'Stock' },
    { id: 'khata', label: 'Khata / Parties', short: 'Khata' },
    { id: 'sales', label: 'Sales History', short: 'Sales' },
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

  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-badge" style="width:36px;height:36px;font-size:14px;">AS</div>
          <div>
            <strong>${esc(ws.name)}</strong>
            <small>${esc(ws.role || 'owner')} &bull; ${isSchool ? 'School App' : 'POS & Khata'}</small>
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
          <div style="font-size:11px;opacity:0.75;">DB: ${esc(LocalDB.driver())}</div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title">${esc(navItems.find((n) => n.id === appState.tab)?.label || 'Apna Manager')}</div>
          <div class="topbar-right">
            <button type="button" id="top-update-pill" class="btn btn-sm" style="display:none;background:#0f766e;color:#ffffff;border:none;font-weight:700;">⬆️ Update</button>
            <span id="live-sync-pill" class="pill pill-off"><span class="dot"></span> Checking…</span>
            ${
              !ws.is_demo
                ? `<button type="button" id="top-sync-btn" class="btn btn-outline btn-sm">Sync</button>`
                : `<span class="pill pill-info">Demo Mode</span>`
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
    updatePill.textContent = `⬆️ Update v${currentUpdate.latest_version}`;
    updatePill.addEventListener('click', () => AppUpdater.showModal(currentUpdate));
  }

  root.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.tab = btn.dataset.tab;
      renderAppShell();
    });
  });

  root.querySelector('#top-sync-btn')?.addEventListener('click', async () => {
    await SyncEngine.syncNow();
    renderAppShell();
  });

  const body = root.querySelector('#view-body');
  const navigate = (tab) => {
    appState.tab = tab;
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
}

async function boot() {
  try {
    await LocalDB.init();
    onSyncChange(() => updateStatusPill());
    SyncEngine.sendDevicePing('open');
    AppUpdater.onUpdateAvailable((info) => {
      const pill = document.getElementById('top-update-pill');
      if (pill && info?.update_available) {
        pill.style.display = 'inline-flex';
        pill.textContent = `⬆️ Update v${info.latest_version}`;
        pill.onclick = () => AppUpdater.showModal(info);
      }
    });
    setTimeout(() => {
      AppUpdater.check({ manual: false });
    }, 2000);

    const session = await Auth.getSession();
    const active = await Auth.getActiveWorkspace();

    if (session && active) {
      if (!active.is_demo) {
        SyncEngine.startAutoSync(30000);
      }
      const [hasPin, bioEnabled, bioAvailable] = await Promise.all([
        Auth.hasOfflinePin(),
        Auth.isBiometricEnabled(),
        Biometric.isAvailable(),
      ]);
      const shouldLock = hasPin || (bioEnabled && bioAvailable);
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
