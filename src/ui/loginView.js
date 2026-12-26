import { Auth } from '../services/auth.js';
import { Api, getServerUrl, setServerUrl } from '../services/api.js';
import { Biometric } from '../services/biometric.js';
import { SyncEngine } from '../services/sync.js';
import { LocalDB } from '../db/storage.js';
import { esc, showToast } from './helpers.js';

export async function renderPinLock(root, onUnlocked) {
  const [session, hasPin, bioEnabled, bioAvailable] = await Promise.all([
    Auth.getSession(),
    Auth.hasOfflinePin(),
    Auth.isBiometricEnabled(),
    Biometric.isAvailable(),
  ]);

  const canUseBiometric = bioEnabled && bioAvailable;
  const userEmail = session?.user?.email || '';
  const isDemo = !!session?.is_demo || userEmail === 'demo@offline.local';

  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-header">
          <div class="brand-badge">AS</div>
          <div>
            <div style="font-weight:700;font-size:17px;">App Lock / ایپ لاک</div>
            <div style="font-size:12px;color:var(--muted);">${esc(userEmail)}</div>
          </div>
        </div>
        <div id="pin-msg"></div>

        ${
          canUseBiometric
            ? `<div style="margin-bottom:14px;">
                <button type="button" id="bio-unlock-btn" class="btn btn-primary btn-block" style="padding:12px;font-size:14px;">
                  🔓 Unlock with Fingerprint / Face Lock
                </button>
              </div>`
            : ''
        }

        <div id="pin-main-section">
          ${
            hasPin
              ? `<form id="pin-form">
                  <div class="field">
                    <label>Enter 4-6 Digit PIN / اپنا پن درج کریں</label>
                    <input type="password" inputmode="numeric" id="pin-input" placeholder="••••" required autofocus />
                  </div>
                  <button type="submit" class="btn ${canUseBiometric ? 'btn-outline' : 'btn-primary'} btn-block">Unlock with PIN / پن سے کھولیں</button>
                </form>`
              : ''
          }
          <div style="margin-top:12px;text-align:center;">
            <button type="button" id="forgot-pin-toggle" class="btn btn-outline btn-sm" style="border:none;color:var(--primary);font-size:12px;">
              Forgot PIN? Reset via Email OTP / پن بھول گئے؟
            </button>
          </div>
        </div>

        <div id="forgot-pin-section" style="display:none;margin-top:8px;">
          <div style="font-size:12px;color:var(--muted);margin-bottom:10px;line-height:1.5;">
            Reset your local PIN without losing any saved offline data.<br/>
            <span dir="rtl">اپنا محفوظ ڈیٹا ضائع کیے بغیر نیا پن سیٹ کریں۔</span>
          </div>
          ${
            isDemo
              ? `<button type="button" id="demo-clear-pin-btn" class="btn btn-primary btn-block">Clear Demo PIN &amp; Unlock</button>`
              : `<div id="fp-step1">
                  <div class="field">
                    <label>Account Email / اکاؤنٹ ای میل</label>
                    <input type="email" id="fp-email" value="${esc(userEmail)}" readonly style="opacity:0.85;" />
                  </div>
                  <button type="button" id="fp-send-btn" class="btn btn-primary btn-block">Send 6-Digit Code / کوڈ بھیجیں</button>
                </div>
                <form id="fp-step2" style="display:none;">
                  <div class="field">
                    <label>6-Digit Email Code / ای میل کوڈ</label>
                    <input type="text" inputmode="numeric" maxlength="6" id="fp-otp" placeholder="123456" required />
                  </div>
                  <div class="field">
                    <label>New 4-6 Digit PIN / نیا پن (4 سے 6 ہندسے)</label>
                    <input type="password" inputmode="numeric" maxlength="6" id="fp-new-pin" placeholder="••••" required />
                  </div>
                  <button type="submit" id="fp-verify-btn" class="btn btn-primary btn-block">Verify &amp; Set New PIN / نیا پن سیٹ کریں</button>
                </form>`
          }
          <div style="margin-top:10px;text-align:center;">
            <button type="button" id="fp-back-btn" class="btn btn-outline btn-sm" style="border:none;font-size:12px;">← Back / واپس</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const msgBox = root.querySelector('#pin-msg');

  async function tryBiometric() {
    msgBox.innerHTML = '';
    const ok = await Biometric.authenticate({
      title: 'Unlock Apna Business',
      subtitle: 'Use Fingerprint, Face Lock or Phone PIN',
    });
    if (ok) {
      onUnlocked();
    } else {
      msgBox.innerHTML = `<div class="alert alert-err">Biometric cancelled. Use your PIN below or try again.</div>`;
    }
  }

  root.querySelector('#bio-unlock-btn')?.addEventListener('click', tryBiometric);

  if (canUseBiometric) {
    setTimeout(() => {
      tryBiometric();
    }, 250);
  }

  root.querySelector('#pin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = root.querySelector('#pin-input').value;
    const ok = await Auth.verifyOfflinePin(pin);
    if (!ok) {
      msgBox.innerHTML = `<div class="alert alert-err">Incorrect PIN. / غلط پن ہے۔</div>`;
      return;
    }
    onUnlocked();
  });

  root.querySelector('#forgot-pin-toggle')?.addEventListener('click', () => {
    msgBox.innerHTML = '';
    root.querySelector('#pin-main-section').style.display = 'none';
    root.querySelector('#forgot-pin-section').style.display = 'block';
  });

  root.querySelector('#fp-back-btn')?.addEventListener('click', () => {
    msgBox.innerHTML = '';
    root.querySelector('#forgot-pin-section').style.display = 'none';
    root.querySelector('#pin-main-section').style.display = 'block';
  });

  root.querySelector('#demo-clear-pin-btn')?.addEventListener('click', async () => {
    await Auth.clearOfflinePin();
    showToast('Demo PIN cleared!');
    onUnlocked();
  });

  root.querySelector('#fp-send-btn')?.addEventListener('click', async () => {
    const btn = root.querySelector('#fp-send-btn');
    btn.disabled = true;
    btn.textContent = 'Sending code…';
    msgBox.innerHTML = '';
    try {
      const res = await Api.sendOtp(userEmail, 'pin_reset');
      msgBox.innerHTML = `<div class="alert alert-ok">${esc(res.message || 'Code sent to your email!')}</div>`;
      root.querySelector('#fp-step1').style.display = 'none';
      root.querySelector('#fp-step2').style.display = 'block';
    } catch (err) {
      msgBox.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Send 6-Digit Code / کوڈ بھیجیں';
    }
  });

  root.querySelector('#fp-step2')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#fp-verify-btn');
    const otp = root.querySelector('#fp-otp').value.trim();
    const newPin = root.querySelector('#fp-new-pin').value.trim();
    msgBox.innerHTML = '';

    if (!/^\d{4,6}$/.test(newPin)) {
      msgBox.innerHTML = `<div class="alert alert-err">PIN must be 4 to 6 digits. / پن 4 سے 6 ہندسوں کا ہونا چاہیے۔</div>`;
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Verifying…';
    try {
      await Api.verifyOtp(userEmail, otp);
      await Auth.setOfflinePin(newPin);
      showToast('New PIN saved! Your local data is safe.');
      onUnlocked();
    } catch (err) {
      msgBox.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Verify & Set New PIN / نیا پن سیٹ کریں';
    }
  });
}

async function maybeRenderQuickSecuritySetup(root, onReady) {
  const [hasPin, seenPrompt, bioAvailable] = await Promise.all([
    Auth.hasOfflinePin(),
    Auth.hasSeenPinPrompt(),
    Biometric.isAvailable(),
  ]);

  if (hasPin || seenPrompt) {
    return onReady();
  }

  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-header">
          <div class="brand-badge">🔒</div>
          <div>
            <div style="font-weight:800;font-size:17px;">Quick App Lock / تیز لاک سیٹ کریں</div>
            <div style="font-size:12px;color:var(--muted);">Open app quickly without typing password again</div>
          </div>
        </div>

        <p style="font-size:13px;color:var(--muted);line-height:1.5;margin:0 0 14px;">
          Set a quick 4-6 digit PIN${bioAvailable ? ' and enable Fingerprint / Face Lock' : ''} so you can unlock your offline app in 1 second.
        </p>

        <div id="qsec-msg"></div>

        <form id="qsec-form">
          <div class="field">
            <label>4-6 Digit Quick PIN / 4 سے 6 ہندسوں کا پن</label>
            <input type="password" inputmode="numeric" maxlength="6" id="qsec-pin" placeholder="e.g. 1234" required />
          </div>

          ${
            bioAvailable
              ? `<div style="margin:8px 0 14px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:rgba(15,118,110,0.06);">
                  <label style="display:flex;align-items:center;gap:10px;font-size:13px;font-weight:600;cursor:pointer;">
                    <input type="checkbox" id="qsec-bio" checked />
                    <span>Enable Fingerprint / Face Lock / Phone PIN<br/><small style="font-weight:400;color:var(--muted);">موبائل کا فنگر پرنٹ یا فیس لاک فعال کریں</small></span>
                  </label>
                </div>`
              : ''
          }

          <button type="submit" class="btn btn-primary btn-block">Save Lock &amp; Open App / لاک محفوظ کریں</button>
          <button type="button" id="qsec-skip" class="btn btn-outline btn-block" style="margin-top:8px;">Skip for now / ابھی چھوڑیں</button>
        </form>
      </div>
    </div>
  `;

  root.querySelector('#qsec-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = root.querySelector('#qsec-pin').value.trim();
    const msg = root.querySelector('#qsec-msg');
    try {
      await Auth.setOfflinePin(pin);
      if (bioAvailable) {
        const useBio = !!root.querySelector('#qsec-bio')?.checked;
        await Auth.setBiometricEnabled(useBio);
      }
      await Auth.markPinPromptSeen();
      showToast('Quick Lock enabled! / کوئیک لاک سیٹ ہو گیا');
      onReady();
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
    }
  });

  root.querySelector('#qsec-skip').addEventListener('click', async () => {
    await Auth.markPinPromptSeen();
    onReady();
  });
}

async function finishPostLoginWorkspace(root, workspaces, onReady, statusSetter, msgBox) {
  const supported = workspaces.filter((w) => w.offline_school_supported || w.offline_pos_supported);
  if (supported.length === 0) {
    msgBox.innerHTML = `<div class="alert alert-err">No School or Business Manager workspace found on this account yet.</div>`;
    return false;
  }
  if (supported.length === 1) {
    await Auth.setActiveWorkspace(supported[0]);
    if (statusSetter) statusSetter('Downloading data…');
    await SyncEngine.bootstrap(supported[0].business_id, supported[0].workspace_id, supported[0].template);
    showToast('Data saved locally! / ڈیٹا محفوظ ہو گیا');
    await maybeRenderQuickSecuritySetup(root, onReady);
    return true;
  }
  renderWorkspacePicker(root, supported, () => maybeRenderQuickSecuritySetup(root, onReady));
  return true;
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

        <!-- Standard Email + Password Form -->
        <div id="login-password-view">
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

          <div style="margin-top:10px;text-align:center;">
            <button type="button" id="open-otp-view-btn" class="btn btn-outline btn-block" style="font-size:12px;padding:9px 10px;color:var(--primary);border-color:rgba(15,118,110,0.35);">
              🔑 Forgot Password / Signed up with Google? (Email OTP)
            </button>
            <div style="font-size:11px;color:var(--muted);margin-top:4px;">
              پاسورڈ بھول گئے یا گوگل سے اکاؤنٹ بنایا تھا؟ ای میل کوڈ سے لاگ اِن کریں
            </div>
          </div>
        </div>

        <!-- Email OTP Forgot Password / Google Account Login View -->
        <div id="login-otp-view" style="display:none;">
          <div style="font-size:12px;color:var(--muted);margin-bottom:12px;line-height:1.5;background:rgba(15,118,110,0.06);padding:10px 12px;border-radius:10px;">
            <strong>Google Sign-In / Forgot Password:</strong> Enter your account email. We will send a 6-digit code so you can set a password and sign in immediately.<br/>
            <span dir="rtl">اپنی ای میل لکھیں، 6 ہندسوں کا کوڈ آئے گا، اس سے نیا پاسورڈ لگائیں اور فوراً لاگ اِن ہو جائیں۔</span>
          </div>

          <form id="otp-send-form">
            <div class="field">
              <label>Account Email (Gmail / Email) / اکاؤنٹ ای میل</label>
              <input type="email" id="otp-email" placeholder="yourname@gmail.com" required />
            </div>
            <button type="submit" id="otp-send-btn" class="btn btn-primary btn-block">Send 6-Digit Code / کوڈ بھیجیں</button>
          </form>

          <form id="otp-reset-form" style="display:none;margin-top:12px;">
            <div class="field">
              <label>6-Digit Verification Code / 6 ہندسوں کا کوڈ</label>
              <input type="text" inputmode="numeric" maxlength="6" id="otp-code" placeholder="123456" required />
            </div>
            <div class="field">
              <label>New Password (min 6 chars) / نیا پاسورڈ</label>
              <input type="password" minlength="6" id="otp-new-pass" placeholder="••••••" required />
            </div>
            <button type="submit" id="otp-reset-btn" class="btn btn-primary btn-block">Set Password &amp; Sign In / لاگ اِن کریں</button>
            <button type="button" id="otp-resend-btn" class="btn btn-outline btn-block" style="margin-top:8px;font-size:12px;">Resend Code / دوبارہ کوڈ بھیجیں</button>
          </form>

          <div style="margin-top:12px;text-align:center;">
            <button type="button" id="back-to-login-btn" class="btn btn-outline btn-sm" style="border:none;font-size:12px;">
              ← Back to Password Login / واپس لاگ اِن
            </button>
          </div>
        </div>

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

  const msg = root.querySelector('#login-msg');
  const pwView = root.querySelector('#login-password-view');
  const otpView = root.querySelector('#login-otp-view');

  root.querySelector('#open-otp-view-btn').addEventListener('click', () => {
    msg.innerHTML = '';
    const prefill = root.querySelector('#login-email').value.trim();
    if (prefill) root.querySelector('#otp-email').value = prefill;
    pwView.style.display = 'none';
    otpView.style.display = 'block';
  });

  root.querySelector('#back-to-login-btn').addEventListener('click', () => {
    msg.innerHTML = '';
    otpView.style.display = 'none';
    pwView.style.display = 'block';
  });

  // Standard password login
  root.querySelector('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#login-btn');
    const email = root.querySelector('#login-email').value.trim();
    const pass = root.querySelector('#login-pass').value;
    const srv = root.querySelector('#login-server').value.trim();

    btn.disabled = true;
    btn.textContent = 'Signing in…';
    msg.innerHTML = '';

    try {
      await setServerUrl(srv);
      const { workspaces } = await Auth.loginOnline(email, pass);
      const ok = await finishPostLoginWorkspace(root, workspaces, onReady, (t) => (btn.textContent = t), msg);
      if (!ok) {
        btn.disabled = false;
        btn.textContent = 'Sign In & Download Data / لاگ اِن کریں';
      }
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Sign In & Download Data / لاگ اِن کریں';
    }
  });

  // OTP Step 1: Send 6-digit code
  async function handleSendOtp() {
    const email = root.querySelector('#otp-email').value.trim();
    const srv = root.querySelector('#login-server').value.trim();
    const sendBtn = root.querySelector('#otp-send-btn');
    const resendBtn = root.querySelector('#otp-resend-btn');
    if (!email) return;

    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending code…';
    if (resendBtn) resendBtn.disabled = true;
    msg.innerHTML = '';

    try {
      await setServerUrl(srv);
      const res = await Api.sendOtp(email, 'reset_password');
      msg.innerHTML = `<div class="alert alert-ok">${esc(res.message || '6-digit code sent to your email!')}</div>`;
      root.querySelector('#otp-send-form').style.display = 'none';
      root.querySelector('#otp-reset-form').style.display = 'block';
      root.querySelector('#otp-code').focus();
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send 6-Digit Code / کوڈ بھیجیں';
    } finally {
      if (resendBtn) resendBtn.disabled = false;
    }
  }

  root.querySelector('#otp-send-form').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSendOtp();
  });

  root.querySelector('#otp-resend-btn').addEventListener('click', () => {
    handleSendOtp();
  });

  // OTP Step 2: Verify code, set new password, auto-login & download workspace
  root.querySelector('#otp-reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#otp-reset-btn');
    const email = root.querySelector('#otp-email').value.trim();
    const otp = root.querySelector('#otp-code').value.trim();
    const newPass = root.querySelector('#otp-new-pass').value;
    const srv = root.querySelector('#login-server').value.trim();

    btn.disabled = true;
    btn.textContent = 'Verifying & signing in…';
    msg.innerHTML = '';

    try {
      await setServerUrl(srv);
      const { workspaces } = await Auth.loginWithOtpReset(email, otp, newPass);
      const ok = await finishPostLoginWorkspace(root, workspaces, onReady, (t) => (btn.textContent = t), msg);
      if (!ok) {
        btn.disabled = false;
        btn.textContent = 'Set Password & Sign In / لاگ اِن کریں';
      }
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-err">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Set Password & Sign In / لاگ اِن کریں';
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
