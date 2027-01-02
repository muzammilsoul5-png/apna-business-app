import { LocalDB } from '../db/storage.js';
import { Branding } from './branding.js';
import { esc, money, showToast } from '../ui/helpers.js';

const PAPER_WIDTH_KEY = 'thermal_paper_width';

export const Hardware = {
  async getPaperWidth() {
    const w = await LocalDB.getMeta(PAPER_WIDTH_KEY, '80mm');
    return w === '58mm' ? '58mm' : '80mm';
  },

  async setPaperWidth(width) {
    const clean = width === '58mm' ? '58mm' : '80mm';
    await LocalDB.setMeta(PAPER_WIDTH_KEY, clean);
    return clean;
  },

  /**
   * Print a clean 58mm or 80mm Thermal Receipt (works with USB & Bluetooth thermal printers).
   */
  async printThermalReceipt({ ws, wsMeta = {}, sale, items = [] }) {
    const paper = await this.getPaperWidth();
    const widthMm = paper === '58mm' ? 58 : 80;
    const fontSize = paper === '58mm' ? '11px' : '12px';
    const cur = wsMeta?.currency || 'Rs.';
    const branding = await Branding.get(ws);
    const shopName = (branding.can_custom_brand && branding.brand_name) ? branding.brand_name : (wsMeta?.name || ws?.name || 'Apna Business');
    const brandLogoUrl = branding.can_custom_brand ? branding.brand_logo_url : null;
    const hidePoweredBy = Boolean(branding.can_custom_brand && branding.is_whitelabel_enabled);
    const shopPhone = wsMeta?.invoice?.phone || '';
    const shopAddr = wsMeta?.invoice?.address || '';
    const footer = wsMeta?.invoice?.footer || 'Thank you for shopping with us! — شکریہ';

    const saleItems = Array.isArray(items) && items.length
      ? items
      : Array.isArray(sale?.items)
        ? sale.items
        : [];

    const rowsHtml = saleItems.length
      ? saleItems
          .map((it) => {
            const name = it.product?.name || it.name || 'Item';
            const qty = Number(it.qty || 1);
            const price = Number(it.unit_price ?? it.price ?? 0);
            const lineTotal = Number(it.total ?? qty * price);
            return `<tr>
              <td style="padding:2px 0;">${esc(name)}<br/><span style="color:#444;font-size:10px;">${qty} × ${esc(money(price, cur))}</span></td>
              <td style="text-align:right;vertical-align:top;padding:2px 0;font-weight:700;">${esc(money(lineTotal, cur))}</td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="2" style="padding:4px 0;text-align:center;color:#555;">Bill Summary Receipt</td></tr>`;

    const win = window.open('', '_blank', `width=${paper === '58mm' ? 300 : 380},height=620`);
    if (!win) {
      showToast('Allow pop-ups to print thermal receipt.');
      return;
    }

    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt ${esc(sale?.number || sale?.offline_ref || '')}</title>
  <style>
    @page { size: ${widthMm}mm auto; margin: 0; }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: 6px;
      width: ${widthMm}mm;
      font-family: "Courier New", Courier, monospace;
      font-size: ${fontSize};
      color: #000;
      background: #fff;
      line-height: 1.35;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .line { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; }
    .tot-row td { padding: 2px 0; }
    .no-print { margin-top: 12px; text-align: center; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="center">
    ${brandLogoUrl ? `<img src="${esc(brandLogoUrl)}" alt="" style="max-width:44px;max-height:44px;object-fit:contain;margin-bottom:4px;border-radius:6px;" />` : ''}
    <div class="bold" style="font-size:15px;">${esc(shopName)}</div>
    ${shopAddr ? `<div style="font-size:10px;">${esc(shopAddr)}</div>` : ''}
    ${shopPhone ? `<div style="font-size:10px;">Tel: ${esc(shopPhone)}</div>` : ''}
  </div>
  <div class="line"></div>
  <div>
    <div><strong>Bill #:</strong> ${esc(sale?.number || sale?.offline_ref || '—')}</div>
    <div><strong>Date:</strong> ${esc(sale?.date || new Date().toISOString().slice(0, 10))}</div>
    <div><strong>Customer:</strong> ${esc(sale?.customer_name || 'Walk-in')}</div>
  </div>
  <div class="line"></div>
  <table>
    <thead>
      <tr style="border-bottom:1px dashed #000;">
        <th style="text-align:left;padding-bottom:3px;">Item</th>
        <th style="text-align:right;padding-bottom:3px;">Total</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="line"></div>
  <table>
    ${Number(sale?.discount || 0) > 0 ? `<tr class="tot-row"><td>Discount</td><td style="text-align:right;">-${esc(money(sale.discount, cur))}</td></tr>` : ''}
    <tr class="tot-row bold" style="font-size:14px;">
      <td>NET TOTAL</td>
      <td style="text-align:right;">${esc(money(sale?.total || 0, cur))}</td>
    </tr>
    <tr class="tot-row">
      <td>Paid</td>
      <td style="text-align:right;">${esc(money(sale?.paid || 0, cur))}</td>
    </tr>
    ${
      Number(sale?.due || 0) > 0
        ? `<tr class="tot-row bold"><td>Balance Due</td><td style="text-align:right;">${esc(money(sale.due, cur))}</td></tr>`
        : ''
    }
  </table>
  <div class="line"></div>
  <div class="center" style="font-size:10px;">${esc(footer)}</div>
  ${hidePoweredBy ? '' : '<div class="center" style="font-size:9px;margin-top:4px;color:#555;">Powered by Apna Business Manager</div>'}
  <div class="no-print">
    <button onclick="window.print()" style="padding:8px 16px;font-weight:700;cursor:pointer;">🖨️ Print (${paper})</button>
  </div>
  <script>setTimeout(() => { window.print(); }, 250);</script>
</body>
</html>`);
    win.document.close();
  },

  /**
   * Open Camera Barcode Scanner modal (uses native BarcodeDetector on Android/Chrome + manual/USB fallback).
   */
  openBarcodeScanner(onDetected) {
    let stream = null;
    let rafId = null;
    let closed = false;

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.85);display:flex;align-items:center;justify-content:center;padding:16px;';

    overlay.innerHTML = `
      <div style="width:100%;max-width:420px;background:var(--surface,#fff);color:var(--text,#0f172a);border-radius:16px;padding:18px;border:1px solid var(--border,#e2e8f0);box-shadow:0 20px 50px rgba(0,0,0,0.4);">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <strong style="font-size:15px;">📷 Barcode Scanner / بارکوڈ اسکینر</strong>
          <button type="button" id="bc-close" class="btn btn-outline btn-sm">✕</button>
        </div>
        <div id="bc-cam-wrap" style="position:relative;border-radius:12px;overflow:hidden;background:#000;min-height:210px;display:flex;align-items:center;justify-content:center;">
          <video id="bc-video" autoplay playsinline muted style="width:100%;max-height:260px;object-fit:cover;display:block;"></video>
          <div style="position:absolute;inset:20% 10%;border:2px solid #14b8a6;border-radius:10px;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);"></div>
        </div>
        <div id="bc-status" style="font-size:12px;color:var(--muted,#64748b);margin:8px 0 12px;text-align:center;">
          Point camera at barcode or scan with USB scanner…
        </div>
        <form id="bc-manual-form" style="display:flex;gap:8px;">
          <input id="bc-manual-input" placeholder="Or type / USB-scan barcode…" style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid var(--border,#cbd5e1);" autocomplete="off" />
          <button type="submit" class="btn btn-primary btn-sm">Add</button>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      overlay.remove();
    };

    const submitCode = (rawCode) => {
      const code = String(rawCode || '').trim();
      if (!code) return;
      cleanup();
      if (typeof onDetected === 'function') onDetected(code);
    };

    overlay.querySelector('#bc-close').addEventListener('click', cleanup);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) cleanup();
    });

    const manualInput = overlay.querySelector('#bc-manual-input');
    overlay.querySelector('#bc-manual-form').addEventListener('submit', (e) => {
      e.preventDefault();
      submitCode(manualInput.value);
    });

    const video = overlay.querySelector('#bc-video');
    const statusEl = overlay.querySelector('#bc-status');

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          statusEl.textContent = 'Camera unavailable — use USB scanner or type barcode below.';
          manualInput.focus();
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (closed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});

        if (!('BarcodeDetector' in window)) {
          statusEl.textContent = 'Live camera active. Auto-decode requires Android Chrome/WebView — or enter code below.';
          manualInput.focus();
          return;
        }

        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
        });
        statusEl.textContent = 'Scanning… hold barcode steady inside the green frame.';

        const scanLoop = async () => {
          if (closed) return;
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video);
              if (found && found.length > 0 && found[0].rawValue) {
                submitCode(found[0].rawValue);
                return;
              }
            }
          } catch {
            // ignore frame decode error
          }
          rafId = requestAnimationFrame(scanLoop);
        };
        rafId = requestAnimationFrame(scanLoop);
      } catch {
        statusEl.textContent = 'Camera permission denied — use USB barcode gun or type code below.';
        manualInput.focus();
      }
    })();
  },
};
