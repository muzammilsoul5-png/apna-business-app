import { LocalDB } from '../db/storage.js';
import { BusinessStore } from '../services/business.js';
import { SyncState } from '../services/sync.js';
import { importProductsFromExcel } from '../services/excelImport.js';
import { esc, money, shortTime, showToast } from './helpers.js';

export async function renderBusinessDashboard(el, ws, navigate) {
  const stats = await BusinessStore.getDashboardStats(ws.workspace_id);
  const wsMeta = await LocalDB.getMeta(`workspace_${ws.workspace_id}`, {});
  const cur = wsMeta?.currency || 'Rs.';

  el.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Today's Sales / آج کی سیل</div>
        <div class="stat-value" style="color:var(--ok);">${esc(money(stats.todaySales, cur))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Products / کل آئٹمز</div>
        <div class="stat-value">${stats.totalProducts} <span style="font-size:13px;color:var(--danger);">(${stats.lowStock} low)</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Khata Receivable / لینے ہیں</div>
        <div class="stat-value" style="color:var(--warn);">${esc(money(stats.totalReceivable, cur))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Suppliers Payable / دینے ہیں</div>
        <div class="stat-value" style="color:var(--danger);">${esc(money(stats.totalPayable, cur))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Pending Sync / اپ لوڈ باقی</div>
        <div class="stat-value">${stats.pendingSync}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Quick Actions / فوری کام</h3></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn btn-primary" data-go="pos">New POS Bill / نیا بل بنائیں</button>
        <button class="btn btn-primary" data-go="khata">Khata / کھاتہ وصولی</button>
        <button class="btn btn-outline" data-go="stock">Stock &amp; Products / اسٹاک</button>
        <button class="btn btn-outline" data-go="sales">Sales History / بل لسٹ</button>
        <button class="btn btn-outline" data-go="sync">Sync &amp; Backup / بیک اپ</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Offline Protection / آف لائن سسٹم</h3></div>
      <p style="margin:0;font-size:13.5px;color:var(--muted);line-height:1.6;">
        Storage: <strong>${esc(LocalDB.driver().toUpperCase())}</strong> &bull;
        Last Synced: <strong>${esc(shortTime(SyncState.lastSyncedAt))}</strong><br/>
        POS bills, stock deductions, and Khata entries save immediately to this device and auto-sync when online.
      </p>
    </div>
  `;

  el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.go)));
}

export async function renderPos(el, ws, rerender, state) {
  const [products, parties, accounts] = await Promise.all([
    LocalDB.getAll('products', ws.workspace_id),
    LocalDB.getAll('parties', ws.workspace_id),
    LocalDB.getAll('accounts', ws.workspace_id),
  ]);
  const customers = parties.filter((p) => p.type === 'customer');
  const q = (state.posSearch || '').toLowerCase();
  const filtered = products
    .filter((p) => !q || String(p.name).toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q))
    .slice(0, 40);

  if (!Array.isArray(state.cart)) state.cart = [];
  const subtotal = state.cart.reduce((s, it) => s + Number(it.qty) * Number(it.unit_price), 0);
  const discount = Number(state.posDiscount || 0);
  const total = Math.max(0, subtotal - discount);

  el.innerHTML = `
    <div class="form-grid" style="grid-template-columns:1.3fr 1fr;align-items:start;">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Products / آئٹمز منتخب کریں</h3></div>
        <div class="toolbar">
          <input id="pos-search" placeholder="Search name or barcode…" value="${esc(state.posSearch || '')}" style="flex:1;" />
        </div>
        ${
          filtered.length === 0
            ? `<div class="empty-state">No products found. Add products in the Stock tab first.</div>`
            : `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;">
                ${filtered
                  .map(
                    (p) => `
                  <button type="button" class="btn btn-outline add-cart" data-id="${p.id}" style="flex-direction:column;align-items:flex-start;padding:12px;text-align:left;height:auto;">
                    <strong style="font-size:13.5px;">${esc(p.name)}</strong>
                    <span style="color:var(--primary);font-weight:700;">${esc(money(p.sale_price))}</span>
                    <small style="color:${Number(p.stock_qty) <= Number(p.low_stock_alert || 0) ? 'var(--danger)' : 'var(--muted)'};">Stock: ${p.stock_qty} ${esc(p.unit || 'pcs')}</small>
                  </button>`
                  )
                  .join('')}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Current Bill / بل (${state.cart.length})</h3>
          ${state.cart.length ? `<button type="button" id="clear-cart" class="btn btn-outline btn-sm">Clear</button>` : ''}
        </div>
        ${
          state.cart.length === 0
            ? `<div class="empty-state">Click any product to add to bill.</div>`
            : `<div class="table-wrap" style="margin-bottom:12px;"><table>
                <thead><tr><th>Item</th><th>Qty</th><th>Total</th><th></th></tr></thead>
                <tbody>
                  ${state.cart
                    .map(
                      (it, idx) => `<tr>
                        <td><strong>${esc(it.product.name)}</strong><br/><small>${esc(money(it.unit_price))}</small></td>
                        <td><input type="number" min="0.1" step="any" class="cart-qty" data-idx="${idx}" value="${it.qty}" style="width:64px;padding:4px;" /></td>
                        <td>${esc(money(it.qty * it.unit_price))}</td>
                        <td><button type="button" class="btn btn-danger btn-sm rm-cart" data-idx="${idx}">×</button></td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table></div>`
        }

        <div class="field">
          <label>Customer / کسٹمر (Khata for Udhaar)</label>
          <select id="pos-party">
            <option value="">Walk-in Cash Customer</option>
            ${customers.map((c) => `<option value="${c.id}" ${String(state.posPartyId || '') === String(c.id) ? 'selected' : ''}>${esc(c.name)} (Bal: ${money(c.balance)})</option>`).join('')}
          </select>
        </div>
        <div class="form-grid">
          <div class="field"><label>Discount (Rs.)</label><input id="pos-disc" type="number" min="0" value="${discount}" /></div>
          <div class="field"><label>Paid Cash (Rs.)</label><input id="pos-paid" type="number" min="0" value="${state.posPaid ?? total}" /></div>
        </div>
        ${
          accounts.length
            ? `<div class="field"><label>Account</label>
                <select id="pos-acc">${accounts.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>
              </div>`
            : ''
        }
        <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;margin:10px 0 14px;">
          <span>Net Total:</span><span>${esc(money(total))}</span>
        </div>
        <button type="button" id="save-sale-btn" class="btn btn-ok btn-block" ${state.cart.length === 0 ? 'disabled' : ''}>Save Bill Offline / بل محفوظ کریں</button>
      </div>
    </div>
  `;

  el.querySelector('#pos-search').addEventListener('input', (e) => {
    state.posSearch = e.target.value;
    rerender();
  });

  el.querySelectorAll('.add-cart').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prod = products.find((p) => String(p.id) === btn.dataset.id);
      if (!prod) return;
      const existing = state.cart.find((c) => String(c.product.id) === String(prod.id));
      if (existing) existing.qty = Number(existing.qty) + 1;
      else state.cart.push({ product: prod, qty: 1, unit_price: Number(prod.sale_price || 0) });
      state.posPaid = null;
      rerender();
    });
  });

  el.querySelectorAll('.cart-qty').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const idx = Number(inp.dataset.idx);
      const val = Number(e.target.value);
      if (val > 0 && state.cart[idx]) state.cart[idx].qty = val;
      state.posPaid = null;
      rerender();
    });
  });

  el.querySelectorAll('.rm-cart').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cart.splice(Number(btn.dataset.idx), 1);
      state.posPaid = null;
      rerender();
    });
  });

  el.querySelector('#clear-cart')?.addEventListener('click', () => {
    state.cart = [];
    state.posDiscount = 0;
    state.posPaid = null;
    rerender();
  });

  el.querySelector('#pos-party').addEventListener('change', (e) => {
    state.posPartyId = e.target.value;
  });
  el.querySelector('#pos-disc').addEventListener('change', (e) => {
    state.posDiscount = Number(e.target.value || 0);
    state.posPaid = null;
    rerender();
  });
  el.querySelector('#pos-paid').addEventListener('input', (e) => {
    state.posPaid = Number(e.target.value || 0);
  });

  el.querySelector('#save-sale-btn').addEventListener('click', async () => {
    const partyId = el.querySelector('#pos-party').value;
    const party = partyId ? customers.find((c) => String(c.id) === partyId) : null;
    const accEl = el.querySelector('#pos-acc');
    try {
      const sale = await BusinessStore.createSale(ws.workspace_id, {
        party,
        discount: Number(el.querySelector('#pos-disc').value || 0),
        paid: Number(el.querySelector('#pos-paid').value || 0),
        account_id: accEl ? accEl.value : null,
        items: state.cart,
      });
      state.cart = [];
      state.posDiscount = 0;
      state.posPaid = null;
      showToast(`Bill ${sale.number} saved locally! / بل محفوظ ہو گیا`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderStock(el, ws, rerender) {
  const products = await LocalDB.getAll('products', ws.workspace_id);
  products.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  el.innerHTML = `
    <div class="card" style="border-left:4px solid var(--primary);">
      <div class="card-head"><h3 class="card-title">📥 One-Tap Excel / CSV Product Import</h3></div>
      <div class="toolbar" style="margin-bottom:0;">
        <input type="file" id="prd-excel-file" accept=".xlsx,.xls,.csv" style="flex:1;" />
        <button type="button" id="prd-excel-btn" class="btn btn-primary btn-sm">Import Products</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Add Product / نیا آئٹم شامل کریں</h3></div>
      <form id="prd-form">
        <div class="form-grid">
          <div class="field"><label>Product Name *</label><input id="prd-name" placeholder="e.g. Sugar 1kg" required /></div>
          <div class="field"><label>Barcode / SKU</label><input id="prd-bar" placeholder="Optional" /></div>
          <div class="field"><label>Cost Price (Rs.)</label><input id="prd-cost" type="number" min="0" value="0" /></div>
          <div class="field"><label>Sale Price (Rs.) *</label><input id="prd-sale" type="number" min="0" required /></div>
          <div class="field"><label>Opening Stock</label><input id="prd-stock" type="number" value="0" /></div>
          <div class="field"><label>Low Stock Alert</label><input id="prd-low" type="number" min="0" value="5" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Save Product Offline / آئٹم محفوظ کریں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Stock Inventory (${products.length})</h3></div>
      ${
        products.length === 0
          ? `<div class="empty-state">No products yet. Add your first product above.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Product</th><th>Cost</th><th>Sale Price</th><th>Stock</th><th>Action</th></tr></thead>
              <tbody>
                ${products
                  .map(
                    (p) => `<tr>
                      <td><strong>${esc(p.name)}</strong>${p.barcode ? `<br/><small style="color:var(--muted);">${esc(p.barcode)}</small>` : ''}</td>
                      <td>${esc(money(p.cost_price))}</td>
                      <td><strong>${esc(money(p.sale_price))}</strong></td>
                      <td><span class="pill ${Number(p.stock_qty) <= Number(p.low_stock_alert || 0) ? 'pill-err' : 'pill-ok'}">${p.stock_qty} ${esc(p.unit || 'pcs')}</span></td>
                      <td><button type="button" class="btn btn-outline btn-sm adj-btn" data-id="${p.id}">Adjust Stock</button></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#prd-excel-btn')?.addEventListener('click', async () => {
    const file = el.querySelector('#prd-excel-file')?.files?.[0];
    if (!file) return showToast('Select an Excel (.xlsx) or CSV file first.');
    try {
      const res = await importProductsFromExcel(ws.workspace_id, file);
      showToast(`Imported ${res.imported} product(s) offline!`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#prd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await BusinessStore.createProduct(ws.workspace_id, {
        name: el.querySelector('#prd-name').value,
        barcode: el.querySelector('#prd-bar').value,
        cost_price: el.querySelector('#prd-cost').value,
        sale_price: el.querySelector('#prd-sale').value,
        opening_stock: el.querySelector('#prd-stock').value,
        low_stock_alert: el.querySelector('#prd-low').value,
      });
      showToast('Product saved locally! / آئٹم محفوظ ہو گیا');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelectorAll('.adj-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const prod = products.find((p) => String(p.id) === btn.dataset.id);
      if (!prod) return;
      const qtyStr = window.prompt(`Adjust stock for ${prod.name} (use +10 to add, -2 to reduce):`, '10');
      if (qtyStr === null) return;
      const note = window.prompt('Reason / وجہ:', 'Stock count adjustment');
      if (!note) return;
      try {
        await BusinessStore.adjustStock(ws.workspace_id, prod, { type: 'adjustment', qty: Number(qtyStr), note });
        showToast('Stock adjusted locally!');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

export async function renderKhata(el, ws, rerender) {
  const [parties, accounts] = await Promise.all([
    LocalDB.getAll('parties', ws.workspace_id),
    LocalDB.getAll('accounts', ws.workspace_id),
  ]);
  parties.sort((a, b) => Math.abs(Number(b.balance || 0)) - Math.abs(Number(a.balance || 0)));

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Add Customer / Supplier Khata / نیا کھاتہ</h3></div>
      <form id="pty-form">
        <div class="form-grid">
          <div class="field"><label>Type</label>
            <select id="pty-type"><option value="customer">Customer / کسٹمر</option><option value="supplier">Supplier / سپلائر</option></select>
          </div>
          <div class="field"><label>Name *</label><input id="pty-name" required /></div>
          <div class="field"><label>Phone</label><input id="pty-phone" /></div>
          <div class="field"><label>Opening Balance (Rs.)</label><input id="pty-open" type="number" value="0" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Save Khata Offline / کھاتہ محفوظ کریں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Khata Ledger (${parties.length})</h3>
        ${accounts.length ? `<select id="kht-acc" style="padding:6px 10px;border:1px solid var(--border);border-radius:8px;">${accounts.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>` : ''}
      </div>
      ${
        parties.length === 0
          ? `<div class="empty-state">No Khata accounts yet.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Name</th><th>Type</th><th>Phone</th><th>Balance</th><th>Action</th></tr></thead>
              <tbody>
                ${parties
                  .map((p) => {
                    const bal = Number(p.balance || 0);
                    const cls = bal > 0 ? 'pill-off' : bal < 0 ? 'pill-err' : 'pill-ok';
                    return `<tr>
                      <td><strong>${esc(p.name)}</strong></td>
                      <td>${esc(p.type)}</td>
                      <td>${esc(p.phone || '—')}</td>
                      <td><span class="pill ${cls}">${esc(money(Math.abs(bal)))} ${bal > 0 ? 'Due' : bal < 0 ? 'Payable' : 'Clear'}</span></td>
                      <td>
                        <button type="button" class="btn btn-ok btn-sm kht-btn" data-id="${p.id}" data-dir="in">Receive / وصولی</button>
                        <button type="button" class="btn btn-outline btn-sm kht-btn" data-id="${p.id}" data-dir="out">Pay / ادائیگی</button>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#pty-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await BusinessStore.createParty(ws.workspace_id, {
        type: el.querySelector('#pty-type').value,
        name: el.querySelector('#pty-name').value,
        phone: el.querySelector('#pty-phone').value,
        opening_balance: el.querySelector('#pty-open').value,
      });
      showToast('Khata saved locally! / کھاتہ محفوظ ہو گیا');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelectorAll('.kht-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const party = parties.find((p) => String(p.id) === btn.dataset.id);
      if (!party) return;
      const dir = btn.dataset.dir;
      const amtStr = window.prompt(`${dir === 'in' ? 'Receive cash from' : 'Pay cash to'} ${party.name}:`, String(Math.abs(Number(party.balance || 0)) || ''));
      if (!amtStr) return;
      const accEl = el.querySelector('#kht-acc');
      try {
        await BusinessStore.recordKhataPayment(ws.workspace_id, party, {
          direction: dir,
          amount: Number(amtStr),
          account_id: accEl ? accEl.value : null,
          note: dir === 'in' ? 'Cash received (Offline)' : 'Cash paid (Offline)',
        });
        showToast('Khata payment recorded locally!');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

export async function renderSalesHistory(el, ws) {
  const sales = await LocalDB.getAll('sales', ws.workspace_id);
  sales.sort((a, b) => String(b.updated_at || b.date || '').localeCompare(String(a.updated_at || a.date || '')));

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Sales Bills / سیلز بل (${sales.length})</h3></div>
      ${
        sales.length === 0
          ? `<div class="empty-state">No sales recorded yet.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Bill #</th><th>Date</th><th>Customer</th><th>Total</th><th>Paid</th><th>Due</th><th>Status</th></tr></thead>
              <tbody>
                ${sales
                  .slice(0, 100)
                  .map(
                    (s) => `<tr>
                      <td><strong>${esc(s.number || s.offline_ref)}</strong></td>
                      <td>${esc(s.date || '—')}</td>
                      <td>${esc(s.customer_name || 'Walk-in')}</td>
                      <td><strong>${esc(money(s.total))}</strong></td>
                      <td>${esc(money(s.paid))}</td>
                      <td>${esc(money(s.due))}</td>
                      <td><span class="pill ${s.status === 'paid' ? 'pill-ok' : 'pill-off'}">${esc(s.status)}</span></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;
}
