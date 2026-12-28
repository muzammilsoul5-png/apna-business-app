import { LocalDB } from '../db/storage.js';
import { BusinessStore } from './business.js';
import { todayStr } from './school.js';
import { esc, showToast } from '../ui/helpers.js';

const URDU_DIGITS = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

function normalizeDigits(str) {
  return String(str || '').replace(/[۰-۹]/g, (d) => URDU_DIGITS[d] || d);
}

/**
 * Parse natural Urdu / Roman-Urdu / English voice command into a structured entry.
 * Examples:
 * - "500 rupay bijli bill kharcha" -> { type: 'expense', amount: 500, category: 'Electricity / Bills', note: '500 rupay bijli bill kharcha' }
 * - "Ali se 2000 wasool kiye" -> { type: 'khata_in', amount: 2000, partyQuery: 'Ali', note: '...' }
 * - "Bilal ko 1500 udhaar diya" -> { type: 'khata_out', amount: 1500, partyQuery: 'Bilal', note: '...' }
 */
export function parseVoiceCommand(rawText) {
  const text = normalizeDigits(rawText).trim();
  const lower = text.toLowerCase();

  // Extract first number (handles 500, 1,200, 2500.50)
  const numMatch = text.match(/(\d[\d,]*(?:\.\d+)?)/);
  const amount = numMatch ? Number(numMatch[1].replace(/,/g, '')) : 0;

  // Determine intent
  let type = 'expense';
  if (/(wasool|vasool|receive|received|mila|milay|jama|وصول|ملا|جمع)/i.test(lower)) {
    type = 'khata_in';
  } else if (/(udhaar|udhar|khata|diya|diye|pay|paid to|ادھار|کھاتہ|دیا)/i.test(lower)) {
    type = 'khata_out';
  }

  // Detect expense category
  let category = 'Tea / Misc';
  if (/(bijli|bill|gas|pani|internet|wifi|بجلی|بل|گیس|پانی)/i.test(lower)) {
    category = 'Electricity / Bills';
  } else if (/(kiraya|rent|کرایہ)/i.test(lower)) {
    category = 'Rent';
  } else if (/(salary|tankhwah|tankhwa|staff|تنخواہ)/i.test(lower)) {
    category = 'Salary';
  } else if (/(stationery|supply|supplies|stock|saman|سامان|اسٹیشنری)/i.test(lower)) {
    category = 'Stationery / Supplies';
  }

  // Try to guess a party name for khata intents
  const cleanedName = text
    .replace(/(\d[\d,]*(?:\.\d+)?)/g, '')
    .replace(/(rupay|rupees|rs\.?|pkr|se|ko|ka|ke|ki|mein|likho|wasool|vasool|kiye|mila|udhaar|udhar|khata|diya|diye|kharcha|expense|bill|روپے|سے|کو|کا|کے|کی|میں|لکھو|وصول|ملا|ادھار|کھاتہ|دیا|خرچہ)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    type,
    amount: Number.isFinite(amount) ? amount : 0,
    category,
    partyQuery: cleanedName,
    note: text,
  };
}

export const VoiceEntry = {
  isSupported() {
    return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  },

  async openModal(ws, onSaved) {
    const [parties, accounts] = await Promise.all([
      LocalDB.getAll('parties', ws.workspace_id),
      LocalDB.getAll('accounts', ws.workspace_id),
    ]);

    let recognition = null;
    let listening = false;
    let speechLang = 'ur-PK';

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.82);display:flex;align-items:center;justify-content:center;padding:16px;';

    overlay.innerHTML = `
      <div style="width:100%;max-width:460px;background:var(--surface,#fff);color:var(--text,#0f172a);border-radius:16px;padding:20px;border:1px solid var(--border,#e2e8f0);box-shadow:0 20px 50px rgba(0,0,0,0.4);">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <strong style="font-size:15px;">🎤 AI Urdu Voice Entry / بول کر انٹری کریں</strong>
          <button type="button" id="ve-close" class="btn btn-outline btn-sm">✕</button>
        </div>
        <p style="font-size:12px;color:var(--muted);margin:0 0 12px;">
          بولیں یا لکھیں مثلاً: <em>"500 rupay bijli bill kharcha"</em> یا <em>"Ali se 2000 wasool kiye"</em>
        </p>

        <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
          <button type="button" id="ve-mic-btn" class="btn btn-primary" style="flex:1;">
            🎤 Start Speaking / بولنا شروع کریں
          </button>
          <select id="ve-lang" style="padding:8px 10px;border-radius:10px;border:1px solid var(--border);">
            <option value="ur-PK">اردو (ur-PK)</option>
            <option value="en-PK">English (en-PK)</option>
          </select>
        </div>

        <div class="field" style="margin-bottom:10px;">
          <label>Spoken / Typed Command / آپ کا جملہ</label>
          <input id="ve-transcript" placeholder="e.g. 1200 rupay kiraya kharcha…" autocomplete="off" />
        </div>

        <form id="ve-form" style="border-top:1px solid var(--border);padding-top:12px;margin-top:10px;">
          <div class="form-grid">
            <div class="field">
              <label>Entry Type / قسم</label>
              <select id="ve-type">
                <option value="expense">💸 Expense / خرچہ</option>
                <option value="khata_in">✅ Khata Receive / وصولی</option>
                <option value="khata_out">📒 Khata Pay / ادھار</option>
              </select>
            </div>
            <div class="field">
              <label>Amount (Rs.) *</label>
              <input id="ve-amt" type="number" min="1" required />
            </div>
          </div>

          <div id="ve-cat-wrap" class="field">
            <label>Expense Category / مد</label>
            <select id="ve-cat">
              <option value="Electricity / Bills">Electricity &amp; Bills / بل</option>
              <option value="Rent">Rent / کرایہ</option>
              <option value="Salary">Salary / تنخواہ</option>
              <option value="Stationery / Supplies">Supplies / سامان</option>
              <option value="Tea / Misc">Misc / متفرق</option>
            </select>
          </div>

          <div id="ve-party-wrap" class="field" style="display:none;">
            <label>Khata Party / کسٹمر</label>
            <select id="ve-party">
              <option value="">-- Select Party --</option>
              ${parties.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.type)})</option>`).join('')}
            </select>
          </div>

          <div class="field">
            <label>Note / تفصیل</label>
            <input id="ve-note" placeholder="Voice entry note…" />
          </div>

          <button type="submit" class="btn btn-ok btn-block" style="margin-top:8px;">✓ Confirm &amp; Save Offline / محفوظ کریں</button>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);

    const close = () => {
      if (recognition && listening) {
        try { recognition.stop(); } catch {}
      }
      overlay.remove();
    };

    overlay.querySelector('#ve-close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    const transcriptEl = overlay.querySelector('#ve-transcript');
    const typeEl = overlay.querySelector('#ve-type');
    const amtEl = overlay.querySelector('#ve-amt');
    const catEl = overlay.querySelector('#ve-cat');
    const partyEl = overlay.querySelector('#ve-party');
    const noteEl = overlay.querySelector('#ve-note');
    const catWrap = overlay.querySelector('#ve-cat-wrap');
    const partyWrap = overlay.querySelector('#ve-party-wrap');
    const micBtn = overlay.querySelector('#ve-mic-btn');

    const syncVisibility = () => {
      const isExp = typeEl.value === 'expense';
      catWrap.style.display = isExp ? 'block' : 'none';
      partyWrap.style.display = isExp ? 'none' : 'block';
    };

    const applyParsed = (raw) => {
      const parsed = parseVoiceCommand(raw);
      typeEl.value = parsed.type;
      if (parsed.amount > 0) amtEl.value = String(parsed.amount);
      catEl.value = parsed.category;
      noteEl.value = parsed.note;
      if (parsed.partyQuery && parties.length) {
        const q = parsed.partyQuery.toLowerCase();
        const match = parties.find((p) => String(p.name || '').toLowerCase().includes(q) || q.includes(String(p.name || '').toLowerCase()));
        if (match) partyEl.value = String(match.id);
      }
      syncVisibility();
    };

    typeEl.addEventListener('change', syncVisibility);
    transcriptEl.addEventListener('input', () => applyParsed(transcriptEl.value));
    overlay.querySelector('#ve-lang').addEventListener('change', (e) => {
      speechLang = e.target.value;
    });

    micBtn.addEventListener('click', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        showToast('Mic speech recognition is not supported on this device — type your Urdu/English sentence below.');
        transcriptEl.focus();
        return;
      }
      if (listening && recognition) {
        recognition.stop();
        return;
      }
      recognition = new SR();
      recognition.lang = speechLang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      listening = true;
      micBtn.textContent = '🔴 Listening… Speak now / بولیں…';

      recognition.onresult = (event) => {
        const text = event.results?.[0]?.[0]?.transcript || '';
        transcriptEl.value = text;
        applyParsed(text);
        showToast(`Heard: "${text}"`);
      };
      recognition.onerror = () => {
        showToast('Could not hear clearly — try again or type below.');
      };
      recognition.onend = () => {
        listening = false;
        micBtn.textContent = '🎤 Start Speaking / بولنا شروع کریں';
      };
      try {
        recognition.start();
      } catch {
        listening = false;
        micBtn.textContent = '🎤 Start Speaking / بولنا شروع کریں';
      }
    });

    overlay.querySelector('#ve-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amt = Number(amtEl.value || 0);
      if (amt <= 0) return showToast('Please enter a valid amount.');

      try {
        if (typeEl.value === 'expense') {
          await LocalDB.put('expenses', {
            id: -Math.floor(Date.now() * 100 + Math.random() * 99),
            workspace_id: ws.workspace_id,
            date: todayStr(),
            category: catEl.value,
            amount: amt,
            account_id: accounts[0]?.id || null,
            note: noteEl.value.trim() || 'Voice Entry',
            updated_at: new Date().toISOString(),
          });
          showToast(`🎤 Expense Rs. ${amt} saved! / خرچہ محفوظ ہو گیا`);
        } else {
          const party = parties.find((p) => String(p.id) === partyEl.value);
          if (!party) return showToast('Please select a Khata party first.');
          const dir = typeEl.value === 'khata_in' ? 'in' : 'out';
          await BusinessStore.recordKhataPayment(ws.workspace_id, party, {
            direction: dir,
            amount: amt,
            account_id: accounts[0]?.id || null,
            note: noteEl.value.trim() || 'Voice Entry',
          });
          showToast(`🎤 Khata entry Rs. ${amt} saved for ${party.name}!`);
        }
        close();
        if (typeof onSaved === 'function') onSaved();
      } catch (err) {
        showToast(err.message);
      }
    });
  },
};
