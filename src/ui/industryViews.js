import { LocalDB } from '../db/storage.js';
import { todayStr } from '../services/school.js';
import { esc, money, showToast } from './helpers.js';

function tempId() {
  return -Math.floor(Date.now() * 100 + Math.random() * 99);
}

function openPrintHtml(title, bodyHtml) {
  const win = window.open('', '_blank', 'width=420,height=640');
  if (!win) {
    showToast('Pop-up blocked — allow pop-ups to print.');
    return;
  }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${esc(title)}</title>
    <style>body{font-family:Segoe UI,sans-serif;padding:18px;color:#111}h2,h3{margin:0 0 6px}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border:1px solid #ccc;padding:6px;font-size:13px;text-align:left}.muted{color:#555;font-size:12px}.btn{margin-top:14px;padding:8px 16px}@media print{.btn{display:none}}</style>
  </head><body>${bodyHtml}<button class="btn" onclick="window.print()">Print Now</button></body></html>`);
  win.document.close();
}

// ---------------------------------------------------------------------------
// 1. HEALTHCARE / DOCTORS / CLINIC MODULE
// ---------------------------------------------------------------------------
export async function renderHealthcareView(el, ws, rerender) {
  const [patients, appointments] = await Promise.all([
    LocalDB.getAll('hc_patients', ws.workspace_id),
    LocalDB.getAll('hc_appointments', ws.workspace_id),
  ]);
  const today = todayStr();
  const todayAppts = appointments.filter((a) => a.date === today).sort((a, b) => (b.token_no || 0) - (a.token_no || 0));
  const todayFee = todayAppts.reduce((s, a) => s + Number(a.paid || 0), 0);

  el.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Total Patients / کل مریض</div><div class="stat-value">${patients.length}</div></div>
      <div class="stat-card"><div class="stat-label">Today's Tokens / آج کے ٹوکن</div><div class="stat-value" style="color:var(--primary);">${todayAppts.length}</div></div>
      <div class="stat-card"><div class="stat-label">Today's Fee / آج کی فیس</div><div class="stat-value" style="color:var(--ok);">${esc(money(todayFee))}</div></div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">New Patient &amp; Token / نیا مریض اور ٹوکن</h3></div>
      <form id="hc-form">
        <div class="form-grid">
          <div class="field"><label>Patient Name *</label><input id="hc-name" required /></div>
          <div class="field"><label>Phone</label><input id="hc-phone" /></div>
          <div class="field"><label>Age / Gender</label><input id="hc-age" placeholder="e.g. 32 / Male" /></div>
          <div class="field"><label>Doctor Name</label><input id="hc-doc" placeholder="Dr. Ahmed" /></div>
          <div class="field"><label>Consultation Fee (Rs.)</label><input id="hc-fee" type="number" min="0" value="500" /></div>
          <div class="field"><label>Symptoms / Notes</label><input id="hc-notes" placeholder="Optional" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Issue Token Offline / ٹوکن جاری کریں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Today's Queue (${today})</h3></div>
      ${
        todayAppts.length === 0
          ? `<div class="empty-state">No tokens issued today.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Token #</th><th>Patient</th><th>Doctor</th><th>Fee</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${todayAppts
                  .map(
                    (a) => `<tr>
                      <td><strong>#${a.token_no}</strong></td>
                      <td><strong>${esc(a.patient_name)}</strong>${a.notes ? `<br/><small style="color:var(--muted);">${esc(a.notes)}</small>` : ''}</td>
                      <td>${esc(a.doctor_name || '—')}</td>
                      <td>${esc(money(a.fee))}</td>
                      <td><span class="pill ${a.status === 'done' ? 'pill-ok' : 'pill-off'}">${esc(a.status)}</span></td>
                      <td>
                        <button type="button" class="btn btn-outline btn-sm hc-print" data-id="${a.id}">Print Slip</button>
                        ${a.status !== 'done' ? `<button type="button" class="btn btn-ok btn-sm hc-done" data-id="${a.id}">Done</button>` : ''}
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#hc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = el.querySelector('#hc-name').value.trim();
    if (!name) return;
    const pat = {
      id: tempId(),
      workspace_id: ws.workspace_id,
      mr_no: `MR-${String(patients.length + 1).padStart(4, '0')}`,
      name,
      phone: el.querySelector('#hc-phone').value.trim() || null,
      age: el.querySelector('#hc-age').value.trim() || null,
      gender: null,
      notes: el.querySelector('#hc-notes').value.trim() || null,
      updated_at: new Date().toISOString(),
    };
    await LocalDB.put('hc_patients', pat);
    const fee = Number(el.querySelector('#hc-fee').value || 0);
    await LocalDB.put('hc_appointments', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      token_no: todayAppts.length + 1,
      patient_id: pat.id,
      patient_name: pat.name,
      doctor_name: el.querySelector('#hc-doc').value.trim() || 'Doctor',
      date: today,
      fee,
      paid: fee,
      status: 'waiting',
      notes: pat.notes,
      updated_at: new Date().toISOString(),
    });
    showToast(`Token #${todayAppts.length + 1} issued offline!`);
    rerender();
  });

  el.querySelectorAll('.hc-done').forEach((b) =>
    b.addEventListener('click', async () => {
      const a = appointments.find((x) => String(x.id) === b.dataset.id);
      if (a) {
        await LocalDB.put('hc_appointments', { ...a, status: 'done', updated_at: new Date().toISOString() });
        rerender();
      }
    })
  );

  el.querySelectorAll('.hc-print').forEach((b) =>
    b.addEventListener('click', () => {
      const a = appointments.find((x) => String(x.id) === b.dataset.id);
      if (!a) return;
      openPrintHtml(
        `Token #${a.token_no}`,
        `<h2>${esc(ws.name)}</h2><div class="muted">OPD Token Slip • ${esc(a.date)}</div><hr/>
         <h1>TOKEN #${a.token_no}</h1>
         <p><strong>Patient:</strong> ${esc(a.patient_name)}<br/><strong>Doctor:</strong> ${esc(a.doctor_name)}<br/><strong>Fee Paid:</strong> ${esc(money(a.fee))}</p>`
      );
    })
  );
}

// ---------------------------------------------------------------------------
// 2. SERVICES / REPAIR / WORKSHOP MODULE (JOB CARDS)
// ---------------------------------------------------------------------------
export async function renderServicesView(el, ws, rerender) {
  const jobs = await LocalDB.getAll('svc_jobs', ws.workspace_id);
  jobs.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">New Service Job Card / نیا جاب کارڈ</h3></div>
      <form id="svc-form">
        <div class="form-grid">
          <div class="field"><label>Customer Name *</label><input id="svc-cust" required /></div>
          <div class="field"><label>Phone</label><input id="svc-phone" /></div>
          <div class="field"><label>Device / Vehicle / Item *</label><input id="svc-item" placeholder="e.g. Honda CD70 / iPhone 13" required /></div>
          <div class="field"><label>Issue / Work Required</label><input id="svc-issue" placeholder="Tuning / Screen repair" /></div>
          <div class="field"><label>Estimate (Rs.)</label><input id="svc-est" type="number" min="0" value="0" /></div>
          <div class="field"><label>Advance Paid (Rs.)</label><input id="svc-paid" type="number" min="0" value="0" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Create Job Card Offline / جاب کارڈ بنائیں</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Job Cards (${jobs.length})</h3></div>
      ${
        jobs.length === 0
          ? `<div class="empty-state">No job cards yet.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Job #</th><th>Customer &amp; Item</th><th>Estimate / Paid</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${jobs
                  .map(
                    (j) => `<tr>
                      <td><strong>${esc(j.job_no)}</strong><br/><small>${esc(j.date)}</small></td>
                      <td><strong>${esc(j.customer_name)}</strong> (${esc(j.phone || '—')})<br/><small>${esc(j.item_name)} — ${esc(j.issue || '')}</small></td>
                      <td>${esc(money(j.estimate))}<br/><small style="color:var(--ok);">Paid: ${esc(money(j.paid))}</small></td>
                      <td><span class="pill ${j.status === 'delivered' ? 'pill-ok' : j.status === 'ready' ? 'pill-info' : 'pill-off'}">${esc(j.status)}</span></td>
                      <td>
                        <select class="svc-st" data-id="${j.id}" style="padding:4px 6px;border-radius:6px;border:1px solid var(--border);font-size:12px;">
                          ${['pending', 'working', 'ready', 'delivered'].map((st) => `<option value="${st}" ${j.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                        </select>
                        <button type="button" class="btn btn-outline btn-sm svc-print" data-id="${j.id}">Print</button>
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#svc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await LocalDB.put('svc_jobs', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      job_no: `JOB-${String(jobs.length + 1).padStart(4, '0')}`,
      customer_name: el.querySelector('#svc-cust').value.trim(),
      phone: el.querySelector('#svc-phone').value.trim() || null,
      item_name: el.querySelector('#svc-item').value.trim(),
      issue: el.querySelector('#svc-issue').value.trim() || null,
      estimate: Number(el.querySelector('#svc-est').value || 0),
      paid: Number(el.querySelector('#svc-paid').value || 0),
      status: 'pending',
      date: todayStr(),
      updated_at: new Date().toISOString(),
    });
    showToast('Job card created offline!');
    rerender();
  });

  el.querySelectorAll('.svc-st').forEach((sel) =>
    sel.addEventListener('change', async (e) => {
      const j = jobs.find((x) => String(x.id) === sel.dataset.id);
      if (j) {
        await LocalDB.put('svc_jobs', { ...j, status: e.target.value, updated_at: new Date().toISOString() });
        rerender();
      }
    })
  );

  el.querySelectorAll('.svc-print').forEach((b) =>
    b.addEventListener('click', () => {
      const j = jobs.find((x) => String(x.id) === b.dataset.id);
      if (!j) return;
      openPrintHtml(
        j.job_no,
        `<h2>${esc(ws.name)}</h2><div class="muted">Job Card • ${esc(j.job_no)} • ${esc(j.date)}</div><hr/>
         <p><strong>Customer:</strong> ${esc(j.customer_name)} (${esc(j.phone || '—')})<br/>
         <strong>Item:</strong> ${esc(j.item_name)}<br/>
         <strong>Issue:</strong> ${esc(j.issue || '—')}<br/>
         <strong>Estimate:</strong> ${esc(money(j.estimate))} | <strong>Paid:</strong> ${esc(money(j.paid))}</p>`
      );
    })
  );
}

// ---------------------------------------------------------------------------
// 3. FOOD / RESTAURANT / CAFE MODULE (KOT & ORDERS)
// ---------------------------------------------------------------------------
export async function renderFoodView(el, ws, rerender) {
  const [menu, orders] = await Promise.all([
    LocalDB.getAll('food_menu', ws.workspace_id),
    LocalDB.getAll('food_orders', ws.workspace_id),
  ]);
  orders.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Add Menu Item / مینو آئٹم شامل کریں</h3></div>
      <form id="menu-form">
        <div class="form-grid">
          <div class="field"><label>Dish Name *</label><input id="m-name" placeholder="Chicken Karahi / Zinger" required /></div>
          <div class="field"><label>Category</label><input id="m-cat" placeholder="BBQ / Fast Food / Drinks" /></div>
          <div class="field"><label>Price (Rs.) *</label><input id="m-price" type="number" min="1" required /></div>
        </div>
        <button type="submit" class="btn btn-primary">Add to Menu Offline</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Quick KOT Order / نیا آرڈر (${menu.length} items)</h3></div>
      ${
        menu.length === 0
          ? `<div class="empty-state">Add menu items above to take orders.</div>`
          : `<div class="toolbar">
              <input id="kot-table" placeholder="Table # or Takeaway" value="Table 1" />
              <select id="kot-item">${menu.map((m) => `<option value="${m.id}">${esc(m.name)} — ${money(m.price)}</option>`).join('')}</select>
              <input id="kot-qty" type="number" min="1" value="1" style="width:72px;" />
              <button type="button" id="kot-btn" class="btn btn-ok">Place KOT Order</button>
            </div>`
      }
      ${
        orders.length === 0
          ? ''
          : `<div class="table-wrap"><table>
              <thead><tr><th>Order #</th><th>Table</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${orders
                  .slice(0, 40)
                  .map(
                    (o) => `<tr>
                      <td><strong>${esc(o.order_no)}</strong></td>
                      <td>${esc(o.table_no)}</td>
                      <td>${(o.items || []).map((it) => `${esc(it.name)} ×${it.qty}`).join(', ')}</td>
                      <td><strong>${esc(money(o.total))}</strong></td>
                      <td><span class="pill ${o.status === 'paid' ? 'pill-ok' : 'pill-off'}">${esc(o.status)}</span></td>
                      <td>${o.status !== 'paid' ? `<button type="button" class="btn btn-ok btn-sm kot-pay" data-id="${o.id}">Mark Paid</button>` : '—'}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#menu-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await LocalDB.put('food_menu', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      name: el.querySelector('#m-name').value.trim(),
      category: el.querySelector('#m-cat').value.trim() || 'Main',
      price: Number(el.querySelector('#m-price').value || 0),
      is_active: true,
      updated_at: new Date().toISOString(),
    });
    showToast('Menu item added offline!');
    rerender();
  });

  el.querySelector('#kot-btn')?.addEventListener('click', async () => {
    const item = menu.find((m) => String(m.id) === el.querySelector('#kot-item').value);
    if (!item) return;
    const qty = Math.max(1, Number(el.querySelector('#kot-qty').value || 1));
    await LocalDB.put('food_orders', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      order_no: `KOT-${String(orders.length + 1).padStart(4, '0')}`,
      table_no: el.querySelector('#kot-table').value.trim() || 'Takeaway',
      order_type: 'dine_in',
      items: [{ name: item.name, qty, price: item.price }],
      total: item.price * qty,
      paid: 0,
      status: 'preparing',
      date: todayStr(),
      updated_at: new Date().toISOString(),
    });
    showToast('KOT order placed offline!');
    rerender();
  });

  el.querySelectorAll('.kot-pay').forEach((b) =>
    b.addEventListener('click', async () => {
      const o = orders.find((x) => String(x.id) === b.dataset.id);
      if (o) {
        await LocalDB.put('food_orders', { ...o, paid: o.total, status: 'paid', updated_at: new Date().toISOString() });
        rerender();
      }
    })
  );
}

// ---------------------------------------------------------------------------
// 4. HOSPITALITY / HOTEL / HOSTEL MODULE
// ---------------------------------------------------------------------------
export async function renderHospitalityView(el, ws, rerender) {
  const [units, bookings] = await Promise.all([
    LocalDB.getAll('hosp_units', ws.workspace_id),
    LocalDB.getAll('hosp_bookings', ws.workspace_id),
  ]);

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Add Room / Unit / کمرہ شامل کریں</h3></div>
      <form id="unit-form">
        <div class="form-grid">
          <div class="field"><label>Room / Unit Name *</label><input id="u-name" placeholder="Room 101" required /></div>
          <div class="field"><label>Type</label><input id="u-type" placeholder="AC Deluxe / Hostel Bed" value="Room" /></div>
          <div class="field"><label>Rate / Night (Rs.)</label><input id="u-rate" type="number" min="0" value="3000" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Save Unit Offline</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Guest Check-In / بکنگ</h3></div>
      ${
        units.length === 0
          ? `<div class="empty-state">Add rooms/units above first.</div>`
          : `<form id="bk-form">
              <div class="form-grid">
                <div class="field"><label>Room</label><select id="bk-unit">${units.map((u) => `<option value="${u.id}">${esc(u.name)} (${esc(u.status)})</option>`).join('')}</select></div>
                <div class="field"><label>Guest Name *</label><input id="bk-guest" required /></div>
                <div class="field"><label>Phone</label><input id="bk-phone" /></div>
                <div class="field"><label>CNIC</label><input id="bk-cnic" placeholder="36502-..." /></div>
                <div class="field"><label>Total Charges (Rs.)</label><input id="bk-total" type="number" min="0" value="3000" /></div>
              </div>
              <button type="submit" class="btn btn-ok">Check In Guest Offline</button>
            </form>`
      }
      ${
        bookings.length
          ? `<div class="table-wrap" style="margin-top:14px;"><table>
              <thead><tr><th>Room</th><th>Guest</th><th>Check-In</th><th>Total</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${bookings
                  .map(
                    (b) => `<tr>
                      <td><strong>${esc(b.unit_name)}</strong></td>
                      <td>${esc(b.guest_name)}<br/><small>${esc(b.phone || '')}</small></td>
                      <td>${esc(b.check_in)}</td>
                      <td>${esc(money(b.total))}</td>
                      <td><span class="pill ${b.status === 'checked_out' ? 'pill-ok' : 'pill-off'}">${esc(b.status)}</span></td>
                      <td>${b.status !== 'checked_out' ? `<button type="button" class="btn btn-outline btn-sm bk-out" data-id="${b.id}">Check Out</button>` : '—'}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>`
          : ''
      }
    </div>
  `;

  el.querySelector('#unit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await LocalDB.put('hosp_units', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      name: el.querySelector('#u-name').value.trim(),
      type: el.querySelector('#u-type').value.trim() || 'Room',
      rate: Number(el.querySelector('#u-rate').value || 0),
      status: 'available',
      updated_at: new Date().toISOString(),
    });
    showToast('Room added offline!');
    rerender();
  });

  el.querySelector('#bk-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = units.find((x) => String(x.id) === el.querySelector('#bk-unit').value);
    if (!u) return;
    await LocalDB.put('hosp_bookings', {
      id: tempId(),
      workspace_id: ws.workspace_id,
      unit_id: u.id,
      unit_name: u.name,
      guest_name: el.querySelector('#bk-guest').value.trim(),
      phone: el.querySelector('#bk-phone').value.trim() || null,
      cnic: el.querySelector('#bk-cnic').value.trim() || null,
      check_in: todayStr(),
      check_out: null,
      total: Number(el.querySelector('#bk-total').value || u.rate || 0),
      paid: 0,
      status: 'checked_in',
      updated_at: new Date().toISOString(),
    });
    await LocalDB.put('hosp_units', { ...u, status: 'occupied', updated_at: new Date().toISOString() });
    showToast('Guest checked in offline!');
    rerender();
  });

  el.querySelectorAll('.bk-out').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const b = bookings.find((x) => String(x.id) === btn.dataset.id);
      if (!b) return;
      await LocalDB.put('hosp_bookings', { ...b, status: 'checked_out', paid: b.total, check_out: todayStr(), updated_at: new Date().toISOString() });
      const u = units.find((x) => String(x.id) === String(b.unit_id));
      if (u) await LocalDB.put('hosp_units', { ...u, status: 'available', updated_at: new Date().toISOString() });
      rerender();
    })
  );
}
