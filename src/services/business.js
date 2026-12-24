import { LocalDB } from '../db/storage.js';
import { SyncEngine, SyncState } from './sync.js';
import { todayStr } from './school.js';

function txId(prefix) {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function tempId() {
  return -Math.floor(Date.now() * 100 + Math.random() * 99);
}

async function enqueue(workspaceId, clientTxId, type, data) {
  await LocalDB.put('sync_queue', {
    client_tx_id: clientTxId,
    workspace_id: workspaceId,
    type,
    data,
    status: 'pending',
    entity_type: null,
    entity_id: null,
    message: null,
    created_at: new Date().toISOString(),
    synced_at: null,
  });
  await SyncEngine.refreshCounts(workspaceId);
  if (SyncState.serverOnline) {
    SyncEngine.syncNow().catch(() => {});
  }
}

export const BusinessStore = {
  async getDashboardStats(workspaceId) {
    const [products, parties, sales, queue] = await Promise.all([
      LocalDB.getAll('products', workspaceId),
      LocalDB.getAll('parties', workspaceId),
      LocalDB.getAll('sales', workspaceId),
      LocalDB.getAll('sync_queue', workspaceId),
    ]);

    const today = todayStr();
    const todaySales = sales
      .filter((s) => s.date === today && s.status !== 'void')
      .reduce((sum, s) => sum + Number(s.total || 0), 0);
    const lowStock = products.filter(
      (p) => p.track_stock && Number(p.stock_qty || 0) <= Number(p.low_stock_alert || 0)
    ).length;
    const totalReceivable = parties
      .filter((p) => p.type === 'customer' && Number(p.balance || 0) > 0)
      .reduce((sum, p) => sum + Number(p.balance || 0), 0);
    const totalPayable = parties
      .filter((p) => p.type === 'supplier' && Number(p.balance || 0) < 0)
      .reduce((sum, p) => sum + Math.abs(Number(p.balance || 0)), 0);

    return {
      totalProducts: products.length,
      lowStock,
      todaySales,
      totalReceivable,
      totalPayable,
      pendingSync: queue.filter((q) => q.status === 'pending').length,
    };
  },

  async createProduct(workspaceId, data) {
    const name = String(data.name || '').trim();
    if (!name) throw new Error('Product name is required. / پراڈکٹ کا نام لازمی ہے۔');

    const clientTxId = txId('prd');
    const opening = Number(data.opening_stock || 0);
    const salePrice = Math.max(0, Number(data.sale_price || 0));
    const row = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      name,
      sku: String(data.sku || '').trim() || null,
      barcode: String(data.barcode || '').trim() || null,
      category: String(data.category || '').trim() || null,
      unit: 'pcs',
      cost_price: Math.max(0, Number(data.cost_price || 0)),
      sale_price: salePrice,
      wholesale_price: Number(data.wholesale_price || 0) > 0 ? Number(data.wholesale_price) : salePrice,
      stock_qty: data.track_stock === false ? 0 : opening,
      low_stock_alert: Math.max(0, Number(data.low_stock_alert || 5)),
      track_stock: data.track_stock !== false,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('products', row);
    await enqueue(workspaceId, clientTxId, 'product.create', {
      name: row.name,
      sku: row.sku,
      barcode: row.barcode,
      category: row.category,
      cost_price: row.cost_price,
      sale_price: row.sale_price,
      wholesale_price: row.wholesale_price,
      low_stock_alert: row.low_stock_alert,
      track_stock: row.track_stock,
      opening_stock: opening,
    });
    return row;
  },

  async adjustStock(workspaceId, product, { type, qty, note }) {
    const num = Number(qty || 0);
    if (!num) throw new Error('Enter quantity. / مقدار درج کریں۔');
    const cleanNote = String(note || '').trim();
    if (!cleanNote) throw new Error('Please write a reason. / وجہ لکھیں۔');

    const delta = type === 'damage' ? -Math.abs(num) : num;
    const updated = {
      ...product,
      stock_qty: Math.round((Number(product.stock_qty || 0) + delta) * 1000) / 1000,
      updated_at: new Date().toISOString(),
    };
    await LocalDB.put('products', updated);

    const opData = { type, qty: delta, note: cleanNote };
    if (product.id > 0) opData.product_id = product.id;
    else opData.product_ref = product.client_tx_id;

    await enqueue(workspaceId, txId('stk'), 'stock.adjust', opData);
    return updated;
  },

  async createParty(workspaceId, data) {
    const name = String(data.name || '').trim();
    if (!name) throw new Error('Party name is required. / نام لازمی ہے۔');
    const type = data.type === 'supplier' ? 'supplier' : 'customer';
    const opening = Number(data.opening_balance || 0);
    const balance = type === 'customer' ? opening : -opening;

    const clientTxId = txId('pty');
    const row = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      type,
      name,
      phone: String(data.phone || '').trim() || null,
      address: String(data.address || '').trim() || null,
      price_tier: data.price_tier === 'wholesale' ? 'wholesale' : 'retail',
      credit_limit: data.credit_limit ? Number(data.credit_limit) : null,
      balance,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('parties', row);
    await enqueue(workspaceId, clientTxId, 'party.create', {
      type: row.type,
      name: row.name,
      phone: row.phone,
      address: row.address,
      price_tier: row.price_tier,
      credit_limit: row.credit_limit,
      opening_balance: opening,
    });
    return row;
  },

  async createSale(workspaceId, { party = null, customer_name = '', discount = 0, paid = 0, account_id = null, items = [] }) {
    if (!items.length) throw new Error('Add at least 1 product to the bill.');

    const subtotal = items.reduce((s, it) => s + Number(it.qty) * Number(it.unit_price), 0);
    const disc = Math.max(0, Number(discount || 0));
    const total = Math.max(0, Math.round((subtotal - disc) * 100) / 100);
    const paidAmt = Math.min(total, Math.max(0, Number(paid || 0)));
    const due = Math.max(0, Math.round((total - paidAmt) * 100) / 100);

    if (due > 0 && !party) {
      throw new Error('Select a Khata Customer for credit/udhaar sales. / ادھار بل کے لیے کسٹمر منتخب کریں۔');
    }

    const clientTxId = txId('sal');
    const offlineRef = `OFF-${String(Date.now()).slice(-6)}`;
    const date = todayStr();

    // Update local stock immediately
    for (const it of items) {
      const prod = await LocalDB.get('products', it.product.id);
      if (prod && prod.track_stock) {
        await LocalDB.put('products', {
          ...prod,
          stock_qty: Math.round((Number(prod.stock_qty || 0) - Number(it.qty)) * 1000) / 1000,
          updated_at: new Date().toISOString(),
        });
      }
    }

    // Update customer Khata balance if credit due
    if (party && due > 0) {
      const freshParty = (await LocalDB.get('parties', party.id)) || party;
      await LocalDB.put('parties', {
        ...freshParty,
        balance: Math.round((Number(freshParty.balance || 0) + due) * 100) / 100,
        updated_at: new Date().toISOString(),
      });
    }

    const saleRow = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      number: offlineRef,
      offline_ref: offlineRef,
      date,
      party_id: party ? party.id : null,
      party_ref: party && party.id < 0 ? party.client_tx_id : null,
      customer_name: party ? party.name : (customer_name || 'Walk-in Customer'),
      total,
      paid: paidAmt,
      due,
      status: due <= 0 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid',
      account_id: account_id ? Number(account_id) : null,
      updated_at: new Date().toISOString(),
    };
    await LocalDB.put('sales', saleRow);

    const opData = {
      offline_ref: offlineRef,
      date,
      customer_name: saleRow.customer_name,
      discount: disc,
      paid: paidAmt,
      account_id: saleRow.account_id,
      items: items.map((it) => {
        const entry = { qty: Number(it.qty), unit_price: Number(it.unit_price) };
        if (it.product.id > 0) entry.product_id = it.product.id;
        else entry.product_ref = it.product.client_tx_id;
        return entry;
      }),
    };
    if (party) {
      if (party.id > 0) opData.party_id = party.id;
      else opData.party_ref = party.client_tx_id;
    }

    await enqueue(workspaceId, clientTxId, 'sale.create', opData);
    return saleRow;
  },

  async recordKhataPayment(workspaceId, party, { direction, amount, account_id = null, note = '' }) {
    const amt = Math.round((Number(amount) || 0) * 100) / 100;
    if (amt <= 0) throw new Error('Enter a valid amount.');

    const delta = direction === 'in' ? -amt : amt;
    const updated = {
      ...party,
      balance: Math.round((Number(party.balance || 0) + delta) * 100) / 100,
      updated_at: new Date().toISOString(),
    };
    await LocalDB.put('parties', updated);

    const opData = {
      amount: amt,
      account_id: account_id ? Number(account_id) : null,
      date: todayStr(),
      note: String(note || '').trim() || null,
    };
    if (party.id > 0) opData.party_id = party.id;
    else opData.party_ref = party.client_tx_id;

    await enqueue(workspaceId, txId('kht'), direction === 'in' ? 'khata.receive' : 'khata.pay', opData);
    return updated;
  },
};
