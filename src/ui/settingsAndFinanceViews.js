import { LocalDB } from '../db/storage.js';
import { Auth } from '../services/auth.js';
import { Biometric } from '../services/biometric.js';
import { AppUpdater } from '../services/updater.js';
import { Preferences } from '../services/preferences.js';
import { Hardware } from '../services/hardware.js';
import { SmsGateway, SmsGatewayState } from '../services/smsGateway.js';
import { getServerUrl, setServerUrl } from '../services/api.js';
import { SyncEngine } from '../services/sync.js';
import { todayStr } from '../services/school.js';
import { esc, money, showToast } from './helpers.js';

export async function renderExpensesAndCashbook(el, ws, rerender) {
  const [expenses, invoices, sales, accounts] = await Promise.all([
    LocalDB.getAll('expenses', ws.workspace_id),
    LocalDB.getAll('fee_invoices', ws.workspace_id),
    LocalDB.getAll('sales', ws.workspace_id),
    LocalDB.getAll('accounts', ws.workspace_id),
  ]);

  expenses.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const feeIn = invoices.reduce((s, i) => s + Number(i.paid || 0), 0);
  const saleIn = sales.reduce((s, i) => s + Number(i.paid || 0), 0);
  const totalIn = feeIn + saleIn;
  const totalOut = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const net = totalIn - totalOut;

  el.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Total Cash In / کل آمدن</div>
        <div class="stat-value" style="color:var(--ok);">${esc(money(totalIn))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Expenses / کل اخراجات</div>
        <div class="stat-value" style="color:var(--danger);">${esc(money(totalOut))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Net Cash Balance / موجودہ کیش</div>
        <div class="stat-value" style="color:${net >= 0 ? 'var(--primary)' : 'var(--danger)'};">${esc(money(net))}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Add Daily Expense / نیا خرچہ درج کریں</h3></div>
      <form id="exp-form">
        <div class="form-grid">
          <div class="field"><label>Date</label><input id="exp-date" type="date" value="${todayStr()}" required /></div>
          <div class="field"><label>Category / مد</label>
            <select id="exp-cat">
              <option value="Salary">Salary / تنخواہ</option>
              <option value="Rent">Rent / کرایہ</option>
              <option value="Electricity / Bills">Electricity &amp; Bills / بل</option>
              <option value="Stationery / Supplies">Supplies / سامان</option>
              <option value="Tea / Misc">Misc / متفرق</option>
            </select>
          </div>
          <div class="field"><label>Amount (Rs.) *</label><input id="exp-amt" type="number" min="1" required /></div>
          <div class="field"><label>Note / تفصیل</label><input id="exp-note" placeholder="Optional details" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Save Expense Offline / خرچہ محفوظ کریں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Expense History (${expenses.length})</h3></div>
      ${
        expenses.length === 0
          ? `<div class="empty-state">No expenses recorded yet.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Date</th><th>Category</th><th>Note</th><th>Amount</th></tr></thead>
              <tbody>
                ${expenses
                  .slice(0, 100)
                  .map(
                    (e) => `<tr>
                      <td>${esc(e.date)}</td>
                      <td><strong>${esc(e.category)}</strong></td>
                      <td>${esc(e.note || '—')}</td>
                      <td style="color:var(--danger);font-weight:700;">${esc(money(e.amount))}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#exp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amt = Number(el.querySelector('#exp-amt').value || 0);
    if (amt <= 0) return;
    await LocalDB.put('expenses', {
      id: -Math.floor(Date.now() * 100 + Math.random() * 99),
      workspace_id: ws.workspace_id,
      date: el.querySelector('#exp-date').value || todayStr(),
      category: el.querySelector('#exp-cat').value,
      amount: amt,
      account_id: accounts[0]?.id || null,
      note: el.querySelector('#exp-note').value.trim() || null,
      updated_at: new Date().toISOString(),
    });
    showToast('Expense saved locally! / خرچہ محفوظ ہو گیا');
    rerender();
  });
}

export async function renderReportsView(el, ws) {
  const isSchool = ws.template === 'education';
  if (isSchool) {
    const [students, invoices] = await Promise.all([
      LocalDB.getAll('students', ws.workspace_id),
      LocalDB.getAll('fee_invoices', ws.workspace_id),
    ]);
    const stuMap = new Map(students.map((s) => [String(s.id), s]));
    const unpaid = invoices.filter((i) => Number(i.due || 0) > 0 && i.status !== 'void');
    const totalDue = unpaid.reduce((s, i) => s + Number(i.due || 0), 0);

    el.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Fee Defaulters Report / بقایا فیس لسٹ (${unpaid.length})</h3>
          <span class="pill pill-err">Total Pending: ${esc(money(totalDue))}</span>
        </div>
        ${
          unpaid.length === 0
            ? `<div class="empty-state">All fee challans are paid!</div>`
            : `<div class="table-wrap"><table>
                <thead><tr><th>Student</th><th>Phone</th><th>Month</th><th>Due</th><th>WhatsApp</th></tr></thead>
                <tbody>
                  ${unpaid
                    .map((i) => {
                      const st = stuMap.get(String(i.student_id));
                      const phone = String(st?.phone || '').replace(/[^0-9]/g, '');
                      const waPhone = phone.startsWith('0') ? `92${phone.slice(1)}` : phone;
                      const text = encodeURIComponent(
                        `Assalam-o-Alaikum, Fee reminder for ${st?.name || 'Student'} (${i.billing_month}): Due Rs. ${i.due}. Please submit fee at ${ws.name}.`
                      );
                      return `<tr>
                        <td><strong>${esc(st?.name || `#${i.student_id}`)}</strong></td>
                        <td>${esc(st?.phone || '—')}</td>
                        <td>${esc(i.billing_month)}</td>
                        <td style="color:var(--danger);font-weight:700;">${esc(money(i.due))}</td>
                        <td>${waPhone ? `<a class="btn btn-ok btn-sm" style="text-decoration:none;" target="_blank" href="https://wa.me/${waPhone}?text=${text}">WhatsApp Reminder</a>` : '—'}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table></div>`
        }
      </div>
    `;
  } else {
    const [products, parties, sales] = await Promise.all([
      LocalDB.getAll('products', ws.workspace_id),
      LocalDB.getAll('parties', ws.workspace_id),
      LocalDB.getAll('sales', ws.workspace_id),
    ]);
    const lowStock = products.filter((p) => p.track_stock && Number(p.stock_qty || 0) <= Number(p.low_stock_alert || 0));
    const debtors = parties.filter((p) => Number(p.balance || 0) > 0);
    const totalSales = sales.reduce((s, x) => s + Number(x.total || 0), 0);

    el.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Total Sales Recorded</div><div class="stat-value" style="color:var(--ok);">${esc(money(totalSales))}</div></div>
        <div class="stat-card"><div class="stat-label">Low Stock Items</div><div class="stat-value" style="color:var(--danger);">${lowStock.length}</div></div>
        <div class="stat-card"><div class="stat-label">Customers With Due</div><div class="stat-value" style="color:var(--warn);">${debtors.length}</div></div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">Low Stock Alert / کم اسٹاک لسٹ</h3></div>
        ${
          lowStock.length === 0
            ? `<div class="empty-state">All items are well stocked.</div>`
            : `<div class="table-wrap"><table>
                <thead><tr><th>Product</th><th>Current Stock</th><th>Alert Level</th></tr></thead>
                <tbody>${lowStock.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td style="color:var(--danger);font-weight:700;">${p.stock_qty}</td><td>${p.low_stock_alert}</td></tr>`).join('')}</tbody>
              </table></div>`
        }
      </div>
    `;
  }
}

export async function renderSettingsView(el, ws, rerender, onLogout) {
  const [wsMeta, hasPin, bioEnabled, bioAvailable, serverUrl, paperWidth] = await Promise.all([
    LocalDB.getMeta(`workspace_${ws.workspace_id}`, {}),
    Auth.hasOfflinePin(),
    Auth.isBiometricEnabled(),
    Biometric.isAvailable(),
    getServerUrl(),
    Hardware.getPaperWidth(),
  ]);
  const dbPath =
    typeof window !== 'undefined' && window.apnaNativeDb?.getDbFilePath
      ? await window.apnaNativeDb.getDbFilePath()
      : 'Browser IndexedDB (Local Device)';

  const currentTheme = Preferences.getTheme();
  const currentLang = Preferences.getLang();

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Appearance &amp; Language / تھیم اور زبان</h3></div>
      <div class="form-grid">
        <div class="field">
          <label>App Language / ایپ کی زبان</label>
          <div style="display:flex;gap:8px;">
            <button type="button" id="lang-en-btn" class="btn ${currentLang === 'en' ? 'btn-primary' : 'btn-outline'} btn-sm">English (LTR)</button>
            <button type="button" id="lang-ur-btn" class="btn ${currentLang === 'ur' ? 'btn-primary' : 'btn-outline'} btn-sm">اردو (RTL)</button>
          </div>
        </div>
        <div class="field">
          <label>Color Theme / کلر تھیم</label>
          <div style="display:flex;gap:8px;">
            <button type="button" id="theme-light-btn" class="btn ${currentTheme === 'light' ? 'btn-primary' : 'btn-outline'} btn-sm">☀️ Light Mode</button>
            <button type="button" id="theme-dark-btn" class="btn ${currentTheme === 'dark' ? 'btn-primary' : 'btn-outline'} btn-sm">🌙 Dark Mode</button>
          </div>
        </div>
        <div class="field">
          <label>Thermal Printer Paper / تھرمل پرنٹر پیپر</label>
          <div style="display:flex;gap:8px;">
            <button type="button" id="paper-58-btn" class="btn ${paperWidth === '58mm' ? 'btn-primary' : 'btn-outline'} btn-sm">🖨️ 58mm (Mini)</button>
            <button type="button" id="paper-80-btn" class="btn ${paperWidth === '80mm' ? 'btn-primary' : 'btn-outline'} btn-sm">🖨️ 80mm (Standard)</button>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">School / Business Profile Settings / سیٹنگز</h3></div>
      <form id="ws-settings-form">
        <div class="form-grid">
          <div class="field"><label>School / Business Name</label><input id="set-name" value="${esc(wsMeta?.name || ws.name)}" required /></div>
          <div class="field"><label>Phone Number (Prints on Challan/Bill)</label><input id="set-phone" value="${esc(wsMeta?.invoice?.phone || '')}" placeholder="0300-1234567" /></div>
          <div class="field"><label>Address</label><input id="set-addr" value="${esc(wsMeta?.invoice?.address || '')}" placeholder="Sahiwal, Punjab" /></div>
          <div class="field"><label>Receipt / Challan Footer Note</label><input id="set-footer" value="${esc(wsMeta?.invoice?.footer || 'Thank you! — شکریہ')}" /></div>
        </div>
        <div style="margin:8px 0 14px;">
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;cursor:pointer;">
            <input type="checkbox" id="set-family" ${wsMeta?.has_family_billing ? 'checked' : ''} />
            Enable Family Code &amp; Parent Portal PIN Access (چائلڈ / پیرنٹ ایکسیس)
          </label>
        </div>
        <button type="submit" class="btn btn-primary">Save Profile Settings / سیٹنگز محفوظ کریں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Security, Offline PIN &amp; Server</h3></div>
      <div class="form-grid">
        <div class="field">
          <label>Offline App Lock PIN (${hasPin ? 'Active' : 'Not Set'})</label>
          <div style="display:flex;gap:8px;">
            <input type="password" inputmode="numeric" id="set-pin" placeholder="4-6 digits" style="flex:1;" />
            <button type="button" id="set-pin-btn" class="btn btn-outline btn-sm">Set PIN</button>
            ${hasPin ? `<button type="button" id="rm-pin-btn" class="btn btn-danger btn-sm">Remove</button>` : ''}
          </div>
        </div>
        ${
          bioAvailable
            ? `<div class="field">
                <label>Mobile Fingerprint / Face Lock / Phone PIN</label>
                <div style="display:flex;align-items:center;gap:10px;padding:6px 0;">
                  <button type="button" id="toggle-bio-btn" class="btn ${bioEnabled ? 'btn-ok' : 'btn-outline'} btn-sm">
                    ${bioEnabled ? '✓ Biometric Lock ON (Tap to Disable)' : '🔓 Enable Fingerprint / Face Lock'}
                  </button>
                </div>
              </div>`
            : ''
        }
        <div class="field">
          <label>Online Sync Server URL</label>
          <div style="display:flex;gap:8px;">
            <input type="url" id="set-srv" value="${esc(serverUrl)}" style="flex:1;" />
            <button type="button" id="set-srv-btn" class="btn btn-outline btn-sm">Save</button>
          </div>
        </div>
      </div>
      <p style="font-size:12px;color:var(--muted);margin:10px 0;">
        Hard Disk Database File: <strong>${esc(dbPath)}</strong> &nbsp;&bull;&nbsp; App Version: <strong>v${esc(AppUpdater.getCurrentVersion())}</strong>
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
        <button type="button" id="check-update-btn" class="btn btn-outline btn-sm">🔄 Check for App Updates / نئی اپ ڈیٹ چیک کریں</button>
        <button type="button" id="set-switch-btn" class="btn btn-danger btn-sm">Switch Workspace / Sign Out</button>
      </div>
    </div>

    <div class="card" style="border-left:4px solid var(--primary);">
      <div class="card-head">
        <h3 class="card-title">📱 Office Android SIM SMS Gateway (آفس سم آٹو SMS)</h3>
        <span class="pill ${SmsGatewayState.enabled ? 'pill-ok' : 'pill-off'}">
          ${SmsGatewayState.enabled ? 'ACTIVE' : 'OFF'}
        </span>
      </div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 10px;">
        اس موبائل کی سم (مفت ماہانہ SMS پیکج) سے سرور کے بقایا فیس/کھاتہ SMS خودکار بھیجیں (12–30 سیکنڈ محفوظ وقفہ، روزانہ حد 350 SMS)۔
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
        <button type="button" id="toggle-smsgw-btn" class="btn ${SmsGatewayState.enabled ? 'btn-danger' : 'btn-ok'} btn-sm" ${ws.is_demo ? 'disabled' : ''}>
          ${SmsGatewayState.enabled ? '⏹ Stop Office SMS Gateway' : '▶ Enable Office SMS Gateway'}
        </button>
        <select id="smsgw-interval" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border);">
          <option value="12" ${SmsGatewayState.intervalSec === 12 ? 'selected' : ''}>Every 12 sec (Safe)</option>
          <option value="15" ${SmsGatewayState.intervalSec === 15 ? 'selected' : ''}>Every 15 sec (Recommended)</option>
          <option value="20" ${SmsGatewayState.intervalSec === 20 ? 'selected' : ''}>Every 20 sec (Extra Safe)</option>
          <option value="30" ${SmsGatewayState.intervalSec === 30 ? 'selected' : ''}>Every 30 sec (Slow)</option>
        </select>
        <button type="button" id="test-smsgw-btn" class="btn btn-outline btn-sm" ${ws.is_demo ? 'disabled' : ''}>
          ⚡ Pull &amp; Send 1 Now
        </button>
      </div>
      <div style="font-size:12px;color:var(--muted);">
        Status: <strong>${esc(SmsGatewayState.lastStatus)}</strong> &bull;
        Sent Today: <strong>${SmsGatewayState.sentToday} / ${SmsGatewayState.dailyCap}</strong> &bull;
        Pending: <strong>${SmsGatewayState.pendingCount}</strong>
        ${SmsGatewayState.lastError ? `<div style="color:var(--danger);margin-top:4px;">⚠️ ${esc(SmsGatewayState.lastError)}</div>` : ''}
      </div>
      ${
        SmsGateway.isSupported()
          ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;">
              <input id="direct-test-sms-phone" placeholder="Test Phone e.g. 03001234567" style="flex:1;min-width:170px;" />
              <button type="button" id="direct-test-sms-btn" class="btn btn-outline btn-sm">🧪 Send 1 Test SIM SMS</button>
            </div>`
          : ''
      }
    </div>
  `;

  el.querySelector('#lang-en-btn')?.addEventListener('click', async () => {
    await Preferences.setLang('en');
    showToast('Language set to English');
    rerender();
  });
  el.querySelector('#lang-ur-btn')?.addEventListener('click', async () => {
    await Preferences.setLang('ur');
    showToast('زبان اردو سیٹ کر دی گئی ہے');
    rerender();
  });
  el.querySelector('#theme-light-btn')?.addEventListener('click', async () => {
    await Preferences.setTheme('light');
    showToast('Light Mode enabled');
    rerender();
  });
  el.querySelector('#theme-dark-btn')?.addEventListener('click', async () => {
    await Preferences.setTheme('dark');
    showToast('Dark Mode enabled / ڈارک موڈ آن ہو گیا');
    rerender();
  });
  el.querySelector('#paper-58-btn')?.addEventListener('click', async () => {
    await Hardware.setPaperWidth('58mm');
    showToast('Thermal paper set to 58mm');
    rerender();
  });
  el.querySelector('#paper-80-btn')?.addEventListener('click', async () => {
    await Hardware.setPaperWidth('80mm');
    showToast('Thermal paper set to 80mm');
    rerender();
  });

  el.querySelector('#toggle-smsgw-btn')?.addEventListener('click', async () => {
    const next = !SmsGatewayState.enabled;
    await SmsGateway.setEnabled(next);
    showToast(next ? '📱 Office SMS Gateway started!' : 'Office SMS Gateway stopped.');
    rerender();
  });

  el.querySelector('#smsgw-interval')?.addEventListener('change', async (e) => {
    await SmsGateway.setIntervalSec(Number(e.target.value));
    showToast(`SMS interval set to ${e.target.value}s`);
  });

  el.querySelector('#test-smsgw-btn')?.addEventListener('click', async () => {
    showToast('Checking SMS queue on server…');
    const res = await SmsGateway.pollOnce();
    if (res?.empty) showToast('No pending SMS in queue right now.');
    else if (res?.sent) showToast(`✅ SMS dispatched to ${res.sms.phone}`);
    else if (res?.error) showToast(`⚠️ ${res.error}`);
    rerender();
  });

  el.querySelector('#direct-test-sms-btn')?.addEventListener('click', async () => {
    const phone = el.querySelector('#direct-test-sms-phone')?.value?.trim();
    if (!phone) return showToast('Enter a phone number first.');
    try {
      await SmsGateway.sendTestSms(phone, `Assalam-o-Alaikum! Test SMS from ${ws.name} via Apna Business Office SIM Gateway.`);
      showToast(`✅ Test SIM SMS sent to ${phone}!`);
    } catch (err) {
      showToast(`⚠️ ${err.message}`);
    }
  });

  el.querySelector('#ws-settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updatedMeta = {
      ...wsMeta,
      name: el.querySelector('#set-name').value.trim() || ws.name,
      has_family_billing: el.querySelector('#set-family').checked,
      invoice: {
        ...(wsMeta?.invoice || {}),
        phone: el.querySelector('#set-phone').value.trim(),
        address: el.querySelector('#set-addr').value.trim(),
        footer: el.querySelector('#set-footer').value.trim(),
      },
    };
    await LocalDB.setMeta(`workspace_${ws.workspace_id}`, updatedMeta);
    await Auth.setActiveWorkspace({ ...ws, name: updatedMeta.name });
    showToast('Settings saved locally! / سیٹنگز محفوظ ہو گئیں');
    rerender();
  });

  el.querySelector('#set-pin-btn').addEventListener('click', async () => {
    try {
      await Auth.setOfflinePin(el.querySelector('#set-pin').value);
      showToast('Offline PIN saved!');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#rm-pin-btn')?.addEventListener('click', async () => {
    await Auth.clearOfflinePin();
    showToast('Offline PIN removed.');
    rerender();
  });

  el.querySelector('#toggle-bio-btn')?.addEventListener('click', async () => {
    if (bioEnabled) {
      await Auth.setBiometricEnabled(false);
      showToast('Fingerprint / Face Lock disabled.');
      rerender();
      return;
    }
    const ok = await Biometric.authenticate({
      title: 'Enable Biometric Lock',
      subtitle: 'Verify your Fingerprint, Face Lock or Phone PIN',
    });
    if (ok) {
      await Auth.setBiometricEnabled(true);
      showToast('Fingerprint / Face Lock enabled!');
      rerender();
    } else {
      showToast('Verification cancelled.');
    }
  });

  el.querySelector('#set-srv-btn').addEventListener('click', async () => {
    await setServerUrl(el.querySelector('#set-srv').value);
    await SyncEngine.checkHealth();
    showToast('Server URL saved.');
    rerender();
  });

  el.querySelector('#check-update-btn')?.addEventListener('click', async () => {
    const btn = el.querySelector('#check-update-btn');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
      await AppUpdater.check({ manual: true });
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 Check for App Updates / نئی اپ ڈیٹ چیک کریں';
    }
  });

  el.querySelector('#set-switch-btn').addEventListener('click', async () => {
    if (!window.confirm('Sign out or switch software category? Your local data stays safe on disk.')) return;
    await Auth.logout();
    onLogout();
  });
}
