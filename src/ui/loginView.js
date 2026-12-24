import { Auth } from '../services/auth.js';
import { getServerUrl, setServerUrl } from '../services/api.js';
import { SyncEngine } from '../services/sync.js';
import { LocalDB } from '../db/storage.js';
import { esc, showToast } from './helpers.js';

export async function renderPinLock(root, onUnlocked) {
  const session = await Auth.getSession();
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-header">
          <div class="brand-badge">AS</div>
          <div>
            <div style="font-weight:700;font-size:17px;">Offline App Lock / آف لائن لاک</div>
            <div style="font-size:12px;color:var(--muted);">${esc(session?.user?.email || '')}</div>
          </div>
        </div>
        <div id="pin-msg"></div>
        <form id="pin-form">
          <div class="field">
            <label>Enter 4-6 Digit PIN / اپنا پن درج کریں</label>
            <input type="password" inputmode="numeric" id="pin-input" placeholder="••••" required autofocus />
          </div>
          <button type="submit" class="btn btn-primary btn-block">Unlock App / ایپ کھولیں</button>
        </form>
      </div>
    </div>
  `;

  root.querySelector('#pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = root.querySelector('#pin-input').value;
    const ok = await Auth.verifyOfflinePin(pin);
    if (!ok) {
      root.querySelector('#pin-msg').innerHTML = `<div class="alert alert-err">Incorrect PIN. / غلط پن ہے۔</div>`;
      return;
    }
    onUnlocked();
  });
}

export async function renderLoginView(root, onReady) {
  const serverUrl = await getServerUrl();

  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-header">
          <div class="brand-badge">AS</div>
          <div>
            <div style="font-weight:800;font-size:18px;">Apna Business Manager</div>
            <div style="font-size:12px;color:var(--muted);">Offline-First School &amp; Business App</div>
          </div>
        </div>

        <div id="login-msg"></div>

        <form id="login-form">
          <div class="field">
            <label>Email / ای میل</label>
            <input type="email" id="login-email" placeholder="owner@school.com" required />
          </div>
          <div class="field">
            <label>Password / پاسورڈ</label>
            <input type="password" id="login-pass" placeholder="••••••••" required />
          </div>
          <details style="margin-bottom:14px;font-size:12px;color:var(--muted);">
            <summary style="cursor:pointer;font-weight:600;">Server Settings / سرور سیٹنگز</summary>
            <div class="field" style="margin-top:8px;">
              <label>Server URL</label>
              <input type="url" id="login-server" value="${esc(serverUrl)}" />
            </div>
          </details>
          <button type="submit" id="login-btn" class="btn btn-primary btn-block">Sign In &amp; Download Data / لاگ اِن کریں</button>
        </form>

        <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);text-align:center;">
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Offline Practice Software (All Categories) / آف لائن ڈیمو:</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button type="button" class="btn btn-outline demo-cat" data-cat="education">🏫 School / Academy</button>
            <button type="button" class="btn btn-outline demo-cat" data-cat="retail">🛒 Retail / Wholesale POS</button>
            <button type="button" class="btn btn-outline demo-cat" data-cat="healthcare">🏥 Clinic / Doctors</button>
            <button type="button" class="btn btn-outline demo-cat" data-cat="services">🔧 Services / Workshop</button>
            <button type="button" class="btn btn-outline demo-cat" data-cat="food">🍔 Food / Restaurant</button>
            <button type="button" class="btn btn-outline demo-cat" data-cat="hospitality">🏨 Hotel / Hostel</button>
          </div>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#login-btn');
    const msg = root.querySelector('#login-msg');
    const email = root.querySelector('#login-email').value.trim();
    const pass = root.querySelector('#login-pass').value;
    const srv = root.querySelector('#login-server').value.trim();

    btn.disabled = true;
    btn.textContent = 'Signing in…';
    msg.innerHTML = '';

    try {
      await setServerUrl(srv);
      const { workspaces } = await Auth.loginOnline(email, pass);
      const supported = workspaces.filter((w) => w.offline_school_supported || w.offline_pos_supported);
      if (supported.length === 0) {
        msg.innerHTML = `<div class="alert alert-err">No School or Business Manager workspace found on this account yet.</div>`;
        btn.disabled = false;
        btn.textContent = 'Sign In & Download Data / لاگ اِن کریں';
        return;
      }
      if (supported.length === 1) {
        await Auth.setActiveWorkspace(supported[0]);
        btn.textContent = 'Downloading data…';
        await SyncEngine.bootstrap(supported[0].business_id, supported[0].workspace_id, supported[0].template);
        showToast('Data saved locally! / ڈیٹا محفوظ ہو گیا');
        onReady();
      } else {
        renderWorkspacePicker(root, supported, onReady);
      }
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Sign In & Download Data / لاگ اِن کریں';
    }
  });

  const DEMO_MAP = {
    education: { id: 999999, name: 'Demo School (Offline)' },
    retail: { id: 999998, name: 'Demo Mart — POS & Khata' },
    healthcare: { id: 999997, name: 'Demo Clinic / Doctors' },
    services: { id: 999996, name: 'Demo Workshop & Services' },
    food: { id: 999995, name: 'Demo Restaurant & Cafe' },
    hospitality: { id: 999994, name: 'Demo Hotel / Hostel' },
  };

  async function openDemo(template) {
    const info = DEMO_MAP[template] || DEMO_MAP.retail;
    const isEdu = template === 'education';
    const demoWs = {
      workspace_id: info.id,
      business_id: info.id,
      name: info.name,
      template,
      role: 'owner',
      offline_school_supported: isEdu,
      offline_pos_supported: !isEdu,
      is_demo: true,
    };
    await LocalDB.setMeta('session', {
      token: null,
      user: { id: 0, name: 'Demo Owner', email: 'demo@offline.local' },
      logged_in_at: new Date().toISOString(),
      is_demo: true,
    });
    await LocalDB.setMeta(`workspace_${demoWs.workspace_id}`, {
      id: demoWs.workspace_id,
      business_id: demoWs.business_id,
      name: demoWs.name,
      template,
      currency: 'Rs.',
      has_family_billing: isEdu,
    });
    await LocalDB.putMany('accounts', [
      { id: info.id * 10 + 1, workspace_id: demoWs.workspace_id, name: 'Cash Drawer / کیش دراز', type: 'cash', is_default: true },
      { id: info.id * 10 + 2, workspace_id: demoWs.workspace_id, name: 'Bank / بینک', type: 'bank', is_default: false },
    ]);
    await Auth.setActiveWorkspace(demoWs);
    showToast(`${info.name} ready!`);
    onReady();
  }

  root.querySelectorAll('.demo-cat').forEach((btn) => {
    btn.addEventListener('click', () => openDemo(btn.dataset.cat));
  });
}

export function renderWorkspacePicker(root, workspaces, onReady) {
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-header">
          <div class="brand-badge">AS</div>
          <div>
            <div style="font-weight:700;font-size:17px;">Select School / اسکول منتخب کریں</div>
            <div style="font-size:12px;color:var(--muted);">Choose workspace to download for offline use</div>
          </div>
        </div>
        <div id="ws-msg"></div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${workspaces
            .map(
              (w) => `
            <button type="button" class="btn btn-outline btn-block ws-pick" data-id="${w.business_id}" style="justify-content:space-between;padding:14px;">
              <span><strong>${esc(w.name)}</strong><br/><small style="color:var(--muted);">${esc(w.role)}</small></span>
              <span>Open →</span>
            </button>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('.ws-pick').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ws = workspaces.find((w) => String(w.business_id) === btn.dataset.id);
      if (!ws) return;
      btn.disabled = true;
      btn.textContent = 'Downloading data…';
      try {
        await Auth.setActiveWorkspace(ws);
        await SyncEngine.bootstrap(ws.business_id, ws.workspace_id, ws.template);
        onReady();
      } catch (err) {
        root.querySelector('#ws-msg').innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
        btn.disabled = false;
      }
    });
  });
}
