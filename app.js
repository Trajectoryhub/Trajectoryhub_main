/* Trajectory Hub — cash-flow network
 * Data lives in PostgreSQL behind server.py. Every document is encrypted in the
 * browser with AES-256-GCM (key derived from the user's passphrase) before it is
 * sent, so the database only ever holds ciphertext. */
(() => {
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// The same app runs two separate portfolios: Australia at /hub and India at /india/ (its own database).
const REGION = /^\/india(\/|$)/.test(location.pathname) ? 'IN' : 'AU';
const APP_NAME = REGION === 'IN' ? 'Trajectory Hub (India)' : 'Trajectory Hub (Australia)';
const BASE_CURRENCY = REGION === 'IN' ? 'INR' : 'AUD';
// the Superannuation Manager (Australian super rules) is only part of the Australian portfolio
const SUPER_ON = REGION === 'AU';

/* ------------------------------------------------------------------ */
/* Reference data                                                      */
/* ------------------------------------------------------------------ */
// Defaults for the editable master data (seeded into every new vault)
const DEFAULT_FREQUENCIES = [
  ['daily', 'Daily', 365], ['weekly', 'Weekly', 52], ['biweekly', 'Bi-weekly', 26],
  ['semimonthly', 'Semi-monthly', 24], ['monthly', 'Monthly', 12], ['bimonthly', 'Every 2 months', 6],
  ['quarterly', 'Quarterly', 4], ['semiannual', 'Semi-annually', 2], ['annual', 'Annually', 1],
  ['onetime', 'One-time', 0],
];
const DEFAULT_INFLOW_TYPES = [
  ['salary', 'Salary / Payroll', '💼'], ['checking', 'Checking Account', '🏦'],
  ['savings', 'Savings Account', '🐖'], ['business', 'Business Income', '📈'],
  ['freelance', 'Freelance / Contract', '🧑‍💻'], ['rental', 'Rental Income', '🏘️'],
  ['investment', 'Investments / Dividends', '📊'], ['pension', 'Pension / Retirement', '🌅'],
  ['benefits', 'Government Benefits', '🏛️'], ['side', 'Side Hustle', '⚡'],
  ['gift', 'Gifts / Support', '🎁'], ['super', 'Superannuation', '🦘'], ['other', 'Other', '💰'],
].filter(t => SUPER_ON || t[0] !== 'super');
// inflow types whose account balances count as Investments (until the user sets the flag themselves)
const INVEST_TYPES = new Set(['investment', 'pension', 'super']);
const isInvestType = t => (typeof t?.investment === 'boolean' ? t.investment : INVEST_TYPES.has(t?.id));
const DEFAULT_LOAN_TYPES = [
  ['mortgage', 'Mortgage', '🏠'], ['auto', 'Auto Loan', '🚗'], ['student', 'Student Loan', '🎓'],
  ['personal', 'Personal Loan', '💵'], ['heloc', 'HELOC', '🏡'],
  ['homeequity', 'Home Equity Loan', '🔑'], ['business', 'Business Loan', '🏢'],
  ['sba', 'SBA Loan', '🏛️'], ['payday', 'Payday Loan', '⏱️'], ['medical', 'Medical Loan', '🩺'],
  ['consolidation', 'Debt Consolidation', '🧩'], ['bnpl', 'Buy Now Pay Later', '🛍️'],
  ['family', 'Family / Friend Loan', '🤝'], ['boat', 'Boat / RV Loan', '⛵'], ['other', 'Other', '📄'],
];
const DEFAULT_ICONS = ['🏠','💡','🔥','💧','📱','🌐','📺','🎵','🎮','🚗','⛽','🚌','🛡️','🩺','💊','🦷',
  '🛒','🍽️','☕','🎓','📚','👶','🐶','🏋️','✂️','👕','🧹','🗑️','🏦','💳','🧾','📦',
  '✈️','🎁','💼','🔒','☁️','🖥️','🧠','❤️','🌱','🏥','⚖️','🔧','🅿️','🧸','🏛️','🎟️'];
const seedFrequencies = () => DEFAULT_FREQUENCIES.map(([id, name, perYear], i) => ({ id, name, perYear, createdAt: i }));
const seedTypes = list => list.map(([id, name, icon], i) => ({ id, name, icon, createdAt: i }));

function freqOf(id) {
  const f = state?.frequencies?.find(x => x.id === id);
  return f ? { label: f.name, perYear: Number(f.perYear) || 0, mult: (Number(f.perYear) || 0) / 12 } : { label: 'Monthly', perYear: 12, mult: 1 };
}
const toMonthly = (amt, f) => (Number(amt) || 0) * freqOf(f).mult;
const typeRec = (kind, id) => (state?.[kind === 'inflow' ? 'inflowTypes' : 'loanTypes'] || []).find(t => t.id === id)
  || { id, name: 'Unknown type', icon: kind === 'inflow' ? '💰' : '📄' };
const iconLib = () => (state?.settings?.icons?.length ? state.settings.icons : DEFAULT_ICONS);

const PALETTE = ['#60a5fa','#f472b6','#facc15','#a78bfa','#2dd4bf','#fb923c','#22d3ee',
  '#f87171','#c084fc','#a3e635','#e879f9','#94a3b8'];
const INFLOW_COLOR = '#34d399', LOAN_COLOR = '#fb7185', CARD_COLOR = '#f5a524';
const CARD_NETWORKS = ['Visa', 'Mastercard', 'American Express', 'Other'];
const isDebt = k => k === 'loan' || k === 'card';   // loans and credit cards are both paid off
const UNCAT = { id: '', name: 'Uncategorized', color: '#64748b', icon: '📦' };

const defaultCategories = () => [
  ['Housing', '#60a5fa', '🏠'], ['Utilities', '#facc15', '💡'], ['Phone & Internet', '#22d3ee', '📱'],
  ['Insurance', '#a78bfa', '🛡️'], ['Subscriptions', '#f472b6', '📺'], ['Transportation', '#fb923c', '🚗'],
  ['Food & Groceries', '#a3e635', '🛒'], ['Health', '#2dd4bf', '🩺'], ['Education & Childcare', '#c084fc', '🎓'],
  ['Taxes', '#f87171', '🏛️'],
].map(([name, color, icon], i) => ({ id: uid(), name, color, icon, createdAt: i }));

function uid() {
  const a = crypto.getRandomValues(new Uint8Array(9));
  return 'x' + [...a].map(b => b.toString(36).padStart(2, '0')).join('');
}
// Show only the last 4 characters of an account number in lists and tooltips
const maskAcct = n => { n = String(n || '').replace(/\s+/g, ''); return n ? (n.length > 4 ? '•••• ' + n.slice(-4) : n) : ''; };
const acctTag = n => (maskAcct(n) ? ` · <span class="acct" title="Account number (masked)">${esc(maskAcct(n))}</span>` : '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const emptyState = () => ({
  inflows: [], loans: [], cards: [], bills: [], flows: [], statements: [], bankStatements: [], activity: [],
  categories: defaultCategories(), inflowTypes: seedTypes(DEFAULT_INFLOW_TYPES), loanTypes: seedTypes(DEFAULT_LOAN_TYPES),
  frequencies: seedFrequencies(), settings: { currency: BASE_CURRENCY, icons: [...DEFAULT_ICONS] },
});
const COLL = { inflow: 'inflows', loan: 'loans', card: 'cards', bill: 'bills', category: 'categories', flow: 'flows',
  inflowType: 'inflowTypes', loanType: 'loanTypes', frequency: 'frequencies' };
const NODE_KINDS = ['inflow', 'loan', 'card', 'bill'];
const MASTER_COLLS = ['categories', 'inflowTypes', 'loanTypes', 'frequencies'];
const KIND_LABEL = { inflow: 'inflow', loan: 'loan', card: 'credit card', bill: 'bill', category: 'category', flow: 'flow',
  inflowType: 'inflow type', loanType: 'loan type', frequency: 'frequency' };
const cap1 = s => s[0].toUpperCase() + s.slice(1);

/* ------------------------------------------------------------------ */
/* Encrypted document store (PostgreSQL via server.py + WebCrypto)     */
/* ------------------------------------------------------------------ */
// Every document is encrypted here in the browser before it is sent, so PostgreSQL
// only stores ciphertext. One PBKDF2 run gives 64 bytes: the first 32 are the
// AES-256-GCM key (identical to the key earlier IndexedDB vaults used), the other 32
// are the API token the server checks (it keeps only a SHA-256 hash of it).
const Store = (() => {
  const ITER = 310000, LEGACY_DB = 'trajectoryhub';
  const COLLECTIONS = ['inflows', 'loans', 'cards', 'bills', 'categories', 'flows', 'inflowTypes', 'loanTypes', 'frequencies', 'statements', 'bankStatements', 'activity'];
  const te = new TextEncoder(), td = new TextDecoder();
  let key = null, token = null, meta = null, legacy = null, preload = null;

  const b64 = buf => {
    const bytes = new Uint8Array(buf); let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function api(method, path, body, extra = {}) {
    const headers = { 'X-Requested-With': 'trajectoryhub', ...extra };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetch('api/' + path, { method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw Object.assign(new Error('Cannot reach the Trajectory Hub server'), { status: 0 }); }
    const out = await r.json().catch(() => ({}));
    if (r.status === 401 && out.signedOut) { location.replace('/login?next=' + encodeURIComponent(location.pathname) + location.hash); throw new Error(out.error); }
    if (!r.ok) throw Object.assign(new Error(out.error || `Server error ${r.status}`), { status: r.status });
    return out;
  }

  async function derive(pass, salt, iterations) {
    const base = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, 512));
    const k = await crypto.subtle.importKey('raw', bits.subarray(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const t = b64(bits.subarray(32));
    bits.fill(0);
    return { k, t };
  }
  // Additional authenticated data binds each ciphertext to its collection + id,
  // so records cannot be swapped between slots without detection.
  async function seal(k, obj, aad) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, k, te.encode(JSON.stringify(obj)));
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function open_(k, rec, aad) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv), additionalData: te.encode(aad) }, k, unb64(rec.ct));
    return JSON.parse(td.decode(pt));
  }
  const checkOk = async (k, check) => { try { return (await open_(k, check, 'meta:check')).ok === 'trajectoryhub'; } catch { return false; } };
  const needKey = () => { if (!key) throw new Error('Vault is locked'); };
  const sealDocs = (c, docs) => Promise.all(docs.map(async d => ({ id: d.id, ...(await seal(key, d, `${c}:${d.id}`)) })));

  /* ---- one-time import of a vault that still lives in this browser's IndexedDB ---- */
  const idbReq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function legacyOpen() {
    if (!window.indexedDB || REGION !== 'AU') return null;
    if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === LEGACY_DB)) return null;
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(LEGACY_DB);
      r.onupgradeneeded = () => r.transaction.abort();   // didn't exist: don't create it
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => rej(new Error('IndexedDB is busy'));
    });
    if (!db) return null;
    if (!db.objectStoreNames.contains('meta')) { db.close(); return null; }
    const keyinfo = await idbReq(db.transaction('meta').objectStore('meta').get('keyinfo'));
    if (!keyinfo) { db.close(); return null; }
    return { db, keyinfo };
  }
  async function legacyRaw(db) {
    const names = [...COLLECTIONS, 'meta'].filter(c => db.objectStoreNames.contains(c));
    const t = db.transaction(names);
    const docs = {};
    for (const c of COLLECTIONS) docs[c] = names.includes(c) ? await idbReq(t.objectStore(c).getAll()) : [];
    const settings = await idbReq(t.objectStore('meta').get('settings'));
    docs.meta = settings ? [settings] : [];
    // records were sealed with the same key and the same `collection:id` AAD, so the
    // ciphertext moves across as-is; nothing is decrypted or re-encrypted.
    for (const c in docs) docs[c] = docs[c].map(({ id, iv, ct }) => ({ id, iv, ct }));
    return docs;
  }
  function legacyDelete() {
    if (REGION !== 'AU') return Promise.resolve();
    return new Promise(res => { const r = indexedDB.deleteDatabase(LEGACY_DB); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  }

  return {
    supported: () => !!(window.crypto && crypto.subtle && window.fetch),
    async init() {
      key = token = preload = null;
      if (legacy) { legacy.db.close(); legacy = null; }
      meta = await api('GET', 'vault');
      if (!meta.hasVault) legacy = await legacyOpen().catch(() => null);
      return { hasVault: meta.hasVault || !!legacy, migrating: !meta.hasVault && !!legacy };
    },
    async create(pass) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const { k, t } = await derive(pass, salt, ITER);
      await api('POST', 'vault', { salt: b64(salt), iter: ITER, check: await seal(k, { ok: 'trajectoryhub' }, 'meta:check'), auth: t });
      key = k; token = t; meta = { hasVault: true, salt: b64(salt), iter: ITER };
    },
    async unlock(pass) {
      if (!meta.hasVault && legacy) {                       // first unlock after the move to PostgreSQL
        const ki = legacy.keyinfo;
        const { k, t } = await derive(pass, unb64(ki.salt), ki.iter);
        if (!(await checkOk(k, ki.check))) return false;
        const docs = await legacyRaw(legacy.db);
        await api('POST', 'vault', { salt: ki.salt, iter: ki.iter, check: { iv: ki.check.iv, ct: ki.check.ct }, auth: t, docs });
        key = k; token = t; meta = { hasVault: true, salt: ki.salt, iter: ki.iter };
        // only remove the browser copy once the server returns every record
        const data = await api('GET', 'data');
        const n = o => Object.values(o).reduce((s, l) => s + l.length, 0);
        const got = n(data.collections) + (data.settings ? 1 : 0);
        if (got === n(docs)) { legacy.db.close(); legacy = null; await legacyDelete(); }
        else console.warn(`Migration copied ${got} of ${n(docs)} records; the IndexedDB copy was kept.`);
        preload = data;
        return { migrated: got };
      }
      const { k, t } = await derive(pass, unb64(meta.salt), meta.iter);
      token = t;
      let data;
      try { data = await api('GET', 'data', undefined, { 'X-Vault-Unlock': '1' }); }
      catch (e) { token = null; if (e.status === 401) return false; throw e; }
      if (!(await checkOk(k, data.check))) { token = null; return false; }
      key = k; preload = data;
      return true;
    },
    lock() { key = token = preload = null; },
    async loadAll() {
      needKey();
      const data = preload || await api('GET', 'data');
      preload = null;
      const out = {};
      for (const c of COLLECTIONS) out[c] = await Promise.all((data.collections[c] || []).map(r => open_(key, r, `${c}:${r.id}`)));
      out.settings = data.settings ? await open_(key, data.settings, 'meta:settings') : { currency: BASE_CURRENCY };
      return out;
    },
    async put(c, docs) {
      needKey();
      docs = [].concat(docs);
      if (docs.length) await api('PUT', 'docs/' + c, { docs: await sealDocs(c, docs) });
    },
    async remove(c, ids) {
      needKey();
      ids = [].concat(ids);
      if (ids.length) await api('POST', 'delete/' + c, { ids });
    },
    async saveSettings(s) {
      needKey();
      await api('PUT', 'docs/meta', { docs: [{ id: 'settings', ...(await seal(key, s, 'meta:settings')) }] });
    },
    async replaceAll(state) {
      needKey();
      const docs = {};
      for (const c of COLLECTIONS) docs[c] = await sealDocs(c, state[c]);
      docs.meta = [{ id: 'settings', ...(await seal(key, state.settings, 'meta:settings')) }];
      await api('POST', 'replace', { docs });
    },
    // change the passphrase: everything is re-encrypted here with the new key, then swapped in on the server in one go
    async rekey(state, oldPass, newPass) {
      needKey();
      const old = await derive(oldPass, unb64(meta.salt), meta.iter);
      if (old.t !== token) return false;
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const { k, t } = await derive(newPass, salt, ITER);
      const docs = {};
      for (const c of COLLECTIONS) docs[c] = await Promise.all(state[c].map(async d => ({ id: d.id, ...(await seal(k, d, `${c}:${d.id}`)) })));
      docs.meta = [{ id: 'settings', ...(await seal(k, state.settings, 'meta:settings')) }];
      await api('POST', 'rekey', { salt: b64(salt), iter: ITER, check: await seal(k, { ok: 'trajectoryhub' }, 'meta:check'), auth: t, docs });
      key = k; token = t; meta = { hasVault: true, salt: b64(salt), iter: ITER };
      return true;
    },
    async exportBackup(state) {
      needKey();
      return { format: 'trajectoryhub-backup', v: 1, salt: meta.salt, iter: meta.iter, ...(await seal(key, state, 'backup')) };
    },
    async importBackup(file, askPass) {
      if (file.format !== 'trajectoryhub-backup') throw new Error('Not a Trajectory Hub backup file');
      if (file.salt === meta.salt && file.iter === meta.iter) {
        try { return await open_(key, file, 'backup'); } catch { /* different passphrase, fall through */ }
      }
      const pass = await askPass();
      if (!pass) throw new Error('Restore cancelled');
      const { k } = await derive(pass, unb64(file.salt), file.iter);
      try { return await open_(k, file, 'backup'); } catch { throw new Error('Wrong passphrase for this backup'); }
    },
    // email alerts: GET status, POST test / queue
    mail(method, path = '', body) { return api(method, 'mail' + (path ? '/' + path : ''), body); },
    async destroy() {
      await api('DELETE', 'vault');
      key = token = meta = preload = null;
      if (legacy) { legacy.db.close(); legacy = null; }
      await legacyDelete();
    },
  };
})();

/* ------------------------------------------------------------------ */
/* App state & persistence                                             */
/* ------------------------------------------------------------------ */
let state = null;
const ui = { upOffset: 0, upPay: 'all', expanded: new Set(), sumLayout: 'flow', page: 'home', md: 'inflows', nextEdit: null, tab: 'inflows', editing: null, billFilter: 'all', layout: 'flow', particles: true, connect: false, selected: null, flowDraft: null };
const isMobile = () => window.matchMedia('(max-width: 860px)').matches;

let writeChain = Promise.resolve();
function persist(fn) {
  writeChain = writeChain.then(fn).catch(err => { console.error(err); toast('Could not save: ' + err.message, 'error'); });
  return writeChain;
}

const fmtCache = {};
function money(v, compact) {
  const cur = state?.settings?.currency || BASE_CURRENCY;
  // compact lakhs/crores (₹2.37L) and millions ($1.46M) keep two decimals
  const big = cur === 'INR' ? 1e5 : 1e6;
  const av = Math.abs(v), k = cur + (compact ? 'c' : '') + (av >= big ? 'm' : av >= 1e4 ? 'k' : av >= 1000 ? 'big' : '');
  // rupees use Indian grouping (₹12,34,567; compact ₹12L, ₹1.2Cr)
  fmtCache[k] ||= new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : undefined, {
    style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: compact && av >= big ? 2 : compact || av >= 1000 ? 0 : 2,
    notation: compact && av >= 10000 ? 'compact' : 'standard',
  });
  return fmtCache[k].format(v || 0);
}
const freqLabel = f => freqOf(f).label.toLowerCase();
const catOf = b => state.categories.find(c => c.id === b.categoryId) || UNCAT;
// the inflow account an autopay is drawn from (if recorded and still there)
const autoFrom = it => (it?.autopay && it.autopayFrom ? state.inflows.find(i => i.id === it.autopayFrom) || null : null);
const autopayTag = it => {
  if (!it.autopay) return '';
  const f = autoFrom(it);
  return `<span class="tag" title="${f ? 'Autopay from ' + esc(f.name) : 'Autopay (account not set)'}">autopay${f ? ' · ' + esc(trunc(f.name, 18)) : ''}</span>`;
};
const autopayFields = e => `<label class="check"><input type="checkbox" name="autopay"${e.autopay ? ' checked' : ''}> Autopay enabled</label>
      <div data-autopay-from${e.autopay ? '' : ' hidden'}>
        ${field('Autopay from account', `<select name="autopayFrom">${opt('', state.inflows.length ? 'Choose the account it comes out of…' : 'Add an inflow account first', e.autopayFrom || '')}${state.inflows.map(i => opt(i.id, `${typeRec('inflow', i.type).icon}  ${i.name}${maskAcct(i.accountNumber) ? ' · ' + maskAcct(i.accountNumber) : ''}`, e.autopayFrom || '')).join('')}</select>`)}
      </div>`;
const kindColor = (kind, item) => (kind === 'inflow' ? INFLOW_COLOR : kind === 'loan' ? LOAN_COLOR : kind === 'card' ? CARD_COLOR : catOf(item).color);
const flowMonthly = f => toMonthly(f.amount, f.frequency);

function findNode(id) {
  for (const kind of NODE_KINDS) {
    const item = state[COLL[kind]].find(x => x.id === id);
    if (item) return { kind, item };
  }
  return null;
}
function nodeNeed(kind, item) {
  if (kind === 'inflow') return toMonthly(item.amount, item.frequency);
  if (isDebt(kind)) return toMonthly(item.payment, item.frequency);
  return toMonthly(item.amount, item.frequency);
}
function nodeIcon(kind, item) {
  if (kind === 'inflow' || kind === 'loan') return typeRec(kind, item.type).icon;
  if (kind === 'card') return '💳';
  return item.icon || '🧾';
}
function metrics() {
  const inc = new Map(), out = new Map();
  for (const f of state.flows) {
    const m = flowMonthly(f);
    inc.set(f.to, (inc.get(f.to) || 0) + m);
    out.set(f.from, (out.get(f.from) || 0) + m);
  }
  return { inc, out };
}
function coverage(kind, item, M = metrics()) {
  const own = nodeNeed(kind, item), incoming = M.inc.get(item.id) || 0;
  if (kind === 'inflow') {
    const cap = own + incoming, used = M.out.get(item.id) || 0;
    return { cap, used, frac: cap ? used / cap : (used ? 2 : 0) };
  }
  return { need: own, funded: incoming, frac: own ? incoming / own : (incoming ? 1 : 0) };
}
function payoff(loan) {
  const B = +loan.balance || 0, P = toMonthly(loan.payment, loan.frequency), r = (+loan.rate || 0) / 1200;
  if (!B || !P) return '';
  let n;
  if (!r) n = B / P;
  else if (P <= B * r) return '⚠ payment ≤ interest';
  else n = -Math.log(1 - (r * B) / P) / Math.log(1 + r);
  n = Math.ceil(n);
  const y = Math.floor(n / 12), m = n % 12;
  return `payoff ≈ ${y ? y + 'y ' : ''}${m}m`;
}

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */
let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast show ' + kind;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 2600);
}
const opt = (v, l, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`;
const field = (label, html, cls = '') => `<label class="field ${cls}"><span>${label}</span>${html}</label>`;
const group = (label, html) => `<div class="field"><span>${label}</span>${html}</div>`;
const freqSelect = (name, sel = 'monthly') => `<select name="${name}">${state.frequencies.map(f => opt(f.id, f.name, sel)).join('')}</select>`;
const num = (name, val, extra = '') => `<input name="${name}" type="number" inputmode="decimal" min="0" step="0.01" value="${val ?? ''}" ${extra}>`;
const editingItem = kind => (ui.editing && ui.editing.kind === kind ? state[COLL[kind]].find(x => x.id === ui.editing.id) : null) || {};
const emptyList = msg => `<div class="list-empty">${msg}</div>`;
const formButtons = (e, kind) => `
  <div class="form-actions">
    <button class="btn primary" type="submit">${e.id ? 'Save changes' : 'Add ' + (KIND_LABEL[kind] || kind)}</button>
    ${e.id || e._draft ? '<button class="btn ghost" type="button" data-action="cancel">Cancel</button>' : ''}
  </div>`;
const iconPicker = (sel = '🧾') => `
  <div class="icon-picker">
    <input type="hidden" name="icon" value="${esc(sel)}">
    <div class="icon-grid">${iconLib().map(i => `<button type="button" class="ic${i === sel ? ' selected' : ''}" data-action="pick-icon" data-icon="${i}">${i}</button>`).join('')}</div>
    <input class="ic-custom" placeholder="…or type any emoji" maxlength="8" data-role="ic-custom">
  </div>`;
const colorPicker = (sel = PALETTE[0]) => `
  <div class="color-picker">
    ${PALETTE.map(c => `<button type="button" class="sw${c === sel ? ' selected' : ''}" style="--c:${c}" data-action="pick-color" data-color="${c}"></button>`).join('')}
    <input type="color" name="color" value="${esc(sel)}">
  </div>`;
const bar = (frac, cls = '') => `<div class="bar ${cls}"><i style="width:${Math.min(100, Math.round(frac * 100))}%"></i></div>`;
const statusClass = (kind, frac) => kind === 'inflow' ? (frac > 1.001 ? 'over' : 'ok') : (frac >= 0.995 ? 'ok' : frac > 0 ? 'partial' : 'none');
const itemActions = (kind, id) => `
  <div class="item-actions">
    <button type="button" data-action="edit" data-kind="${kind}" data-id="${id}" title="Edit">✎</button>
    <button type="button" data-action="delete" data-kind="${kind}" data-id="${id}" title="Delete">✕</button>
  </div>`;

/* ------------------------------------------------------------------ */
/* Panel tabs                                                          */
/* ------------------------------------------------------------------ */
const Tabs = {
  inflows(part = 'list') {
    const e = editingItem('inflow'), M = metrics();
    const form = `
    <form class="card form" data-form="inflow">
      <div class="card-title">${e.id ? 'Edit inflow account' : 'New inflow account'}</div>
      ${field('Account name', `<input name="name" required maxlength="60" placeholder="e.g. Main Checking" value="${esc(e.name)}">`)}
      <div class="row">
        ${field('Type', `<select name="type">${state.inflowTypes.map(t => opt(t.id, `${t.icon}  ${t.name}`, e.type || state.inflowTypes[0]?.id)).join('')}</select>`)}
        ${field('Institution', `<input name="institution" maxlength="60" placeholder="optional" value="${esc(e.institution)}">`)}
      </div>
      ${field('Account number', `<input name="accountNumber" maxlength="34" placeholder="optional · e.g. 0012 3456 7890" value="${esc(e.accountNumber)}" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore>`)}
      <div class="row">
        ${field('Amount received', num('amount', e.amount, 'required'))}
        ${field('Frequency', freqSelect('frequency', e.frequency))}
      </div>
      ${field('Current balance', num('balance', e.balance))}
      <p class="form-note">What the account holds today. Adds to <b>Cash in Hand</b>, or to <b>Investments</b> if its type counts as an investment.</p>
      <div class="form-sub" data-super-only${isSuperType(typeRec('inflow', e.type || state.inflowTypes[0]?.id)) ? '' : ' hidden'}>
        <div class="form-sub-h">🦘 Super details <small>from your fund statement and PDS</small></div>
        <div class="row">${field('Member', `<input name="member" maxlength="40" placeholder="e.g. Alex · caps are per person" value="${esc(e.member)}">`)}${field('Product', `<select name="product">${opt('', 'Not set', e.product || '')}${Object.entries(SUPER_PRODUCTS).map(([k, v]) => opt(k, v, e.product || '')).join('')}</select>`)}</div>
        <div class="row">${field('Birth year', `<input name="birthYear" type="number" inputmode="numeric" min="1920" max="2020" placeholder="e.g. 1988" value="${e.birthYear ?? ''}">`)}${field('Retirement age', `<input name="retireAge" type="number" inputmode="numeric" min="55" max="80" placeholder="67" value="${e.retireAge ?? ''}">`)}</div>
        <div class="row">${field('Salary (yearly, before tax)', num('superSalary', e.superSalary))}${field('Employer SG rate %', `<input name="sgRate" type="number" inputmode="decimal" step="0.5" min="12" max="30" placeholder="12" value="${e.sgRate ?? ''}">`)}</div>
        ${field('Paid', `<select name="payFreq">${Object.entries(PAY_PERIODS).map(([k, v]) => opt(k, cap1(k), e.payFreq || 'fortnightly')).join('')}</select>`)}
        <div class="row">${field('Salary sacrifice ($/yr)', num('sacrifice', e.sacrifice))}${field('Personal deductible ($/yr)', num('personalDed', e.personalDed))}</div>
        <div class="row">${field('After-tax contributions ($/yr)', num('personal', e.personal))}${field('Unused concessional cap ($)', num('carryForward', e.carryForward))}</div>
        <p class="form-note">Salary sacrifice and personal deductible contributions count towards the concessional cap; after-tax ones towards the non-concessional cap. Unused cap from the last five years is shown in myGov.</p>
        <div class="row">${field('Admin fee ($/yr)', num('feeAdmin', e.feeAdmin))}${field('Admin fee % of balance', `<input name="adminPct" type="number" inputmode="decimal" step="0.01" min="0" max="3" placeholder="e.g. 0.10" value="${e.adminPct ?? ''}">`)}</div>
        <div class="row">${field('Investment fees &amp; costs %', `<input name="investPct" type="number" inputmode="decimal" step="0.01" min="0" max="3" placeholder="e.g. 0.55" value="${e.investPct ?? e.feePct ?? ''}">`)}${field('Net return % a year', `<input name="returnPct" type="number" inputmode="decimal" step="0.1" min="0" max="15" placeholder="7" value="${e.returnPct ?? ''}">`)}</div>
        <p class="form-note">Net return is what your fund reports for your option: after investment fees, costs and tax. Admin fees are taken off separately.</p>
        <div class="row">${field('Insurance premiums ($/yr)', num('insPremium', e.insPremium))}${field('APRA performance test', `<select name="perfTest">${[['', 'Not recorded'], ['pass', 'Passed'], ['fail', 'Failed']].map(([k, v]) => opt(k, v, e.perfTest || '')).join('')}</select>`)}</div>
      </div>
      ${formButtons(e, 'inflow')}
    </form>`;
    if (part === 'form') return form;
    return `
    <div class="list-head">Inflow accounts <span>${state.inflows.length}</span></div>
    <div class="list">${state.inflows.map(i => {
      const c = coverage('inflow', i, M), t = typeRec('inflow', i.type);
      return `<div class="item${ui.selected === i.id ? ' selected' : ''}" data-id="${i.id}">
        <div class="item-icon" style="--c:${INFLOW_COLOR}">${esc(t.icon)}</div>
        <div class="item-main">
          <div class="item-name">${esc(i.name)}</div>
          <div class="item-sub">${esc(t.name)}${i.institution ? ' · ' + esc(i.institution) : ''}${acctTag(i.accountNumber)} · ${money(i.amount)} ${freqLabel(i.frequency)}</div>
          ${i.balance ? `<div class="item-sub mono">Balance ${money(i.balance)}${isInvestType(t) ? ' · investment' : ''}</div>` : ''}
          ${bar(Math.min(c.frac, 1), statusClass('inflow', c.frac))}
          <div class="item-sub mono">${money(c.used)} of ${money(c.cap)}/mo allocated${c.frac > 1.001 ? ' · <b class="txt-bad">over-allocated</b>' : ''}</div>
        </div>${itemActions('inflow', i.id)}</div>`;
    }).join('') || emptyList('No inflow accounts yet. Add your paycheck, bank accounts or other income.')}</div>`;
  },

  loans(part = 'list') {
    const e = editingItem('loan'), M = metrics();
    const form = `
    <form class="card form" data-form="loan">
      <div class="card-title">${e.id ? 'Edit loan' : 'New loan'}</div>
      ${field('Loan name', `<input name="name" required maxlength="60" placeholder="e.g. Home Mortgage" value="${esc(e.name)}">`)}
      <div class="row">
        ${field('Loan type', `<select name="type">${state.loanTypes.map(t => opt(t.id, `${t.icon}  ${t.name}`, e.type || state.loanTypes[0]?.id)).join('')}</select>`)}
        ${field('Lender', `<input name="lender" maxlength="60" placeholder="optional" value="${esc(e.lender)}">`)}
      </div>
      ${field('Loan account number', `<input name="accountNumber" maxlength="34" placeholder="optional" value="${esc(e.accountNumber)}" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore>`)}
      <div class="row">
        ${field('Balance owed', num('balance', e.balance))}
        ${field('Interest rate (APR %)', num('rate', e.rate))}
      </div>
      <div class="row">
        ${field('Payment amount', num('payment', e.payment, 'required'))}
        ${field('Payment frequency', freqSelect('frequency', e.frequency))}
      </div>
      <div class="row">
        ${field('Due day', `<input name="dueDay" type="number" inputmode="numeric" min="1" max="31" placeholder="1–31" value="${e.dueDay ?? ''}">`)}
        ${field('Term (months)', `<input name="term" type="number" inputmode="numeric" min="0" placeholder="optional" value="${e.term ?? ''}">`)}
      </div>
      ${field('Next due date', `<input name="firstDue" type="date" value="${esc(e.firstDue)}">`)}
      <p class="form-note">Needed for schedules less often than monthly (quarterly, annual…) and to pin weekly payments to a weekday. Otherwise the due day is used.</p>
      ${autopayFields(e)}
      ${formButtons(e, 'loan')}
    </form>`;
    if (part === 'form') return form;
    return `
    <div class="list-head">Loans <span>${state.loans.length}</span></div>
    <div class="list">${state.loans.map(l => {
      const c = coverage('loan', l, M), t = typeRec('loan', l.type);
      return `<div class="item${ui.selected === l.id ? ' selected' : ''}" data-id="${l.id}">
        <div class="item-icon hex" style="--c:${LOAN_COLOR}">${esc(t.icon)}</div>
        <div class="item-main">
          <div class="item-name">${esc(l.name)} ${autopayTag(l)}</div>
          <div class="item-sub">${esc(t.name)}${l.lender ? ' · ' + esc(l.lender) : ''}${acctTag(l.accountNumber)} · ${money(l.payment)} ${freqLabel(l.frequency)}</div>
          <div class="item-sub mono">${l.balance ? money(l.balance) + ' owed' : ''}${l.rate ? ` @ ${(+l.rate).toFixed(2)}%` : ''}${payoff(l) ? ' · ' + payoff(l) : ''}</div>
          ${bar(c.frac, statusClass('loan', c.frac))}
          <div class="item-sub mono">${money(c.funded)} of ${money(c.need)}/mo funded</div>
        </div>${itemActions('loan', l.id)}</div>`;
    }).join('') || emptyList('No loans yet.')}</div>`;
  },

  cards(part = 'list') {
    const e = editingItem('card'), M = metrics();
    const form = `
    <form class="card form" data-form="card">
      <div class="card-title">${e.id ? 'Edit credit card' : 'New credit card'}</div>
      ${field('Card name', `<input name="name" required maxlength="60" placeholder="e.g. Rewards Card" value="${esc(e.name)}">`)}
      <div class="row">
        ${field('Issuer', `<input name="issuer" maxlength="60" placeholder="e.g. your bank" value="${esc(e.issuer)}">`)}
        ${field('Network', `<select name="network">${opt('', '—', e.network || '')}${CARD_NETWORKS.map(x => opt(x, x, e.network || '')).join('')}</select>`)}
      </div>
      ${field('Card number (last 4 is enough)', `<input name="accountNumber" maxlength="34" placeholder="optional · e.g. 4821" value="${esc(e.accountNumber)}" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore>`)}
      <div class="row">
        ${field('Credit limit', num('creditLimit', e.creditLimit))}
        ${field('Current balance', num('balance', e.balance))}
      </div>
      <div class="row">
        ${field('Purchase rate (APR %)', num('rate', e.rate))}
        ${field('Due day', `<input name="dueDay" type="number" inputmode="numeric" min="1" max="31" placeholder="1–31" value="${e.dueDay ?? ''}">`)}
      </div>
      <div class="row">
        ${field('Repayment amount', num('payment', e.payment))}
        ${field('Repayment frequency', freqSelect('frequency', e.frequency))}
      </div>
      <p class="form-note">What you usually pay off the card. Leave it empty to project the minimum repayment.</p>
      ${field('Next due date', `<input name="firstDue" type="date" value="${esc(e.firstDue)}">`)}
      ${autopayFields(e)}
      ${formButtons(e, 'card')}
    </form>`;
    if (part === 'form') return form;
    return `
    <div class="list-head">Credit cards <span>${state.cards.length}</span></div>
    <div class="list">${state.cards.map(k => {
      const c = coverage('card', k, M), lim = +k.creditLimit || 0, u = lim ? (+k.balance || 0) / lim : null;
      return `<div class="item${ui.selected === k.id ? ' selected' : ''}" data-id="${k.id}">
        <div class="item-icon cardi" style="--c:${CARD_COLOR}">💳</div>
        <div class="item-main">
          <div class="item-name">${esc(k.name)} ${autopayTag(k)}</div>
          <div class="item-sub">${[k.issuer, k.network].filter(Boolean).map(esc).join(' · ') || 'Credit card'}${acctTag(k.accountNumber)}${+k.payment ? ` · ${money(k.payment)} ${freqLabel(k.frequency)}` : ' · minimum repayment'}</div>
          <div class="item-sub mono">${money(k.balance || 0)} owed${lim ? ` of ${money(lim, true)} limit · ${(u * 100).toFixed(0)}% used` : ''}${k.rate ? ` @ ${(+k.rate).toFixed(2)}%` : ''}</div>
          ${lim ? `<div class="bar util ${u < 0.3 ? 'ok' : u < 0.5 ? 'partial' : 'none'}" title="Utilisation"><i style="width:${Math.min(100, u * 100).toFixed(0)}%"></i></div>` : ''}
          ${+k.payment ? `${bar(c.frac, statusClass('card', c.frac))}<div class="item-sub mono">${money(c.funded)} of ${money(c.need)}/mo funded</div>` : ''}
        </div>${itemActions('card', k.id)}</div>`;
    }).join('') || emptyList('No credit cards yet. Add each card to track its limit and balance, fund it with flows and plan its payoff in the Credit Card Manager.')}</div>
    ${state.cards.length ? '<a class="inline-link" href="#/cards">Open the Credit Card Manager →</a>' : ''}`;
  },

  bills(part = 'list') {
    const e = ui.editing?.kind === 'bill' ? editingItem('bill') : ui.billDraft || {}, M = metrics();
    const cats = [...state.categories];
    const usedUncat = state.bills.some(b => !state.categories.find(c => c.id === b.categoryId));
    const filtered = state.bills.filter(b => ui.billFilter === 'all' || (b.categoryId || '') === ui.billFilter || (ui.billFilter === '' && catOf(b) === UNCAT));
    const form = `
    <form class="card form" data-form="bill">
      <div class="card-title">${e.id ? 'Edit bill' : e._draft ? e._title || 'New bill from bank statement' : 'New bill'}</div>
      ${field('Bill name', `<input name="name" required maxlength="60" placeholder="e.g. Electricity" value="${esc(e.name)}">`)}
      ${group('Icon', iconPicker(e.icon || '🧾'))}
      <div class="row">
        ${field('Category', `<select name="categoryId">${opt('', `${UNCAT.icon}  ${UNCAT.name}`, e.categoryId ?? cats[0]?.id)}${cats.map(c => opt(c.id, `${c.icon}  ${c.name}`, e.categoryId ?? cats[0]?.id)).join('')}</select>`)}
        ${field('Due day', `<input name="dueDay" type="number" inputmode="numeric" min="1" max="31" placeholder="1–31" value="${e.dueDay ?? ''}">`)}
      </div>
      ${field('Account / customer number', `<input name="accountNumber" maxlength="34" placeholder="optional · as shown on the bill" value="${esc(e.accountNumber)}" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore>`)}
      <a class="inline-link" href="#/master/categories">Manage bill categories →</a>
      <div class="row">
        ${field('Amount', num('amount', e.amount, 'required'))}
        ${field('Frequency', freqSelect('frequency', e.frequency))}
      </div>
      ${field('Next due date', `<input name="firstDue" type="date" value="${esc(e.firstDue)}">`)}
      <p class="form-note">Needed for schedules less often than monthly (quarterly, annual…) and to pin weekly payments to a weekday. Otherwise the due day is used.</p>
      <div class="form-sub" data-ins-only${isInsCat(e.categoryId ?? cats[0]?.id) || e.insType ? '' : ' hidden'}>
        <div class="form-sub-h">🛡️ Policy details <small>for the Insurance Manager</small></div>
        <div class="row">${field('Policy type', `<select name="insType"><option value="">Guess from the name</option>${INS_TYPES.map(t => opt(t.id, `${t.icon}  ${t.name}`, e.insType || '')).join('')}</select>`)}${field('Insurer', `<input name="insurer" maxlength="60" placeholder="optional" value="${esc(e.insurer)}">`)}</div>
        <div class="row">${field('Cover (sum insured)', num('cover', e.cover))}${field('Excess', num('excess', e.excess))}</div>
        ${field('Renewal date', `<input name="renewal" type="date" value="${esc(e.renewal)}">`)}
      </div>
      ${field('Statement match text', `<input name="matchText" maxlength="120" placeholder="optional · e.g. brightpower, energy dd" value="${esc(e.matchText)}" autocomplete="off" spellcheck="false">`)}
      <p class="form-note">How this bill appears on your bank statement. The Bill Manager uses it to find payments; separate alternatives with commas. Left empty, the bill's name is used.</p>
      ${autopayFields(e)}
      ${formButtons(e, 'bill')}
    </form>`;
    if (part === 'form') return form;
    return `
    <div class="list-head">Bills <span>${state.bills.length}</span></div>
    <div class="chips">
      <button type="button" class="chip${ui.billFilter === 'all' ? ' active' : ''}" data-action="filter-cat" data-cat="all">All</button>
      ${cats.filter(c => state.bills.some(b => b.categoryId === c.id)).map(c =>
        `<button type="button" class="chip${ui.billFilter === c.id ? ' active' : ''}" style="--c:${c.color}" data-action="filter-cat" data-cat="${c.id}">${c.icon} ${esc(c.name)}</button>`).join('')}
      ${usedUncat ? `<button type="button" class="chip${ui.billFilter === '' ? ' active' : ''}" data-action="filter-cat" data-cat="">${UNCAT.icon} ${UNCAT.name}</button>` : ''}
    </div>
    <div class="list">${filtered.map(b => {
      const c = coverage('bill', b, M), cat = catOf(b);
      return `<div class="item${ui.selected === b.id ? ' selected' : ''}" data-id="${b.id}">
        <div class="item-icon" style="--c:${cat.color}">${esc(b.icon || '🧾')}</div>
        <div class="item-main">
          <div class="item-name">${esc(b.name)} ${autopayTag(b)}</div>
          <div class="item-sub"><span class="pill" style="--c:${cat.color}">${cat.icon} ${esc(cat.name)}</span> ${money(b.amount)} ${freqLabel(b.frequency)}${b.dueDay ? ` · due ${b.dueDay}` : ''}${acctTag(b.accountNumber)}</div>
          ${bar(c.frac, statusClass('bill', c.frac))}
          <div class="item-sub mono">${money(c.funded)} of ${money(c.need)}/mo funded</div>
        </div>${itemActions('bill', b.id)}</div>`;
    }).join('') || emptyList(state.bills.length ? 'No bills in this category.' : 'No bills yet.')}</div>`;
  },

  flows(part = 'list') {
    const e = editingItem('flow');
    const draft = ui.flowDraft || {};
    const from = e.from || draft.from || state.inflows[0]?.id, to = e.to || draft.to;
    const M = metrics();
    const groups = [
      ['Loans', state.loans.map(l => opt(l.id, `${nodeIcon('loan', l)}  ${l.name}`, to))],
      ['Credit cards', state.cards.map(k => opt(k.id, `💳  ${k.name}`, to))],
      ['Bills', state.bills.map(b => opt(b.id, `${nodeIcon('bill', b)}  ${b.name}`, to))],
      ['Transfer to inflow account', state.inflows.map(i => opt(i.id, `${nodeIcon('inflow', i)}  ${i.name}`, to))],
    ].filter(g => g[1].length);
    const unfunded = [...state.loans.map(l => ['loan', l]), ...state.cards.map(k => ['card', k]), ...state.bills.map(b => ['bill', b])]
      .map(([k, it]) => ({ k, it, c: coverage(k, it, M) })).filter(x => x.c.need > 0 && x.c.frac < 0.995);
    const bySource = state.inflows.map(i => ({ i, flows: state.flows.filter(f => f.from === i.id) })).filter(g => g.flows.length);
    const canFlow = state.inflows.length && (state.loans.length + state.cards.length + state.bills.length + state.inflows.length > 1);
    const form = canFlow ? `
    <form class="card form" data-form="flow">
      <div class="card-title">${e.id ? 'Edit flow' : 'New flow'}</div>
      <div class="flow-pick">
        ${field('From (inflow)', `<select name="from" required>${state.inflows.map(i => opt(i.id, `${nodeIcon('inflow', i)}  ${i.name}`, from)).join('')}</select>`)}
        <div class="flow-arrow">→</div>
        ${field('To', `<select name="to" required><option value="" disabled${to ? '' : ' selected'}>Choose a loan, card or bill…</option>${groups.map(([g, o]) => `<optgroup label="${g}">${o.join('')}</optgroup>`).join('')}</select>`)}
      </div>
      <div class="row">
        ${field('Amount', num('amount', e.amount ?? draft.amount, 'required'))}
        ${field('Frequency', freqSelect('frequency', e.frequency || draft.frequency))}
      </div>
      <button type="button" class="btn ghost sm" data-action="match-target">↺ Match what the target still needs</button>
      ${field('Note', `<input name="note" maxlength="80" placeholder="optional" value="${esc(e.note)}">`)}
      ${formButtons(e, 'flow')}
    </form>` : `<div class="card info">Add at least one <b>inflow account</b> and one <b>loan, credit card or bill</b> to start creating flows.</div>`;
    if (part === 'form') return form;
    return `
    ${unfunded.length ? `
      <div class="list-head">Needs funding <span class="bad">${unfunded.length}</span></div>
      <div class="list compact">${unfunded.map(({ k, it, c }) => `
        <div class="item" data-id="${it.id}">
          <div class="item-icon${k === 'loan' ? ' hex' : k === 'card' ? ' cardi' : ''}" style="--c:${kindColor(k, it)}">${esc(nodeIcon(k, it))}</div>
          <div class="item-main"><div class="item-name">${esc(it.name)}</div>
          <div class="item-sub mono">${money(c.need - c.funded)}/mo uncovered</div></div>
          ${state.inflows.length ? `<button type="button" class="btn ghost sm" data-action="fund" data-id="${it.id}">Fund</button>` : ''}
        </div>`).join('')}</div>` : ''}
    <div class="list-head">Flows <span>${state.flows.length}</span></div>
    <div class="list">${bySource.map(({ i, flows }) => `
      <div class="flow-group">
        <div class="flow-src">${nodeIcon('inflow', i)} ${esc(i.name)} <span class="mono">${money(M.out.get(i.id) || 0)}/mo out</span></div>
        ${flows.map(f => {
          const t = findNode(f.to); if (!t) return '';
          const color = kindColor(t.kind, t.item);
          return `<div class="item flow-item" data-id="${f.to}">
            <div class="flow-line" style="--c:${color}"></div>
            <div class="item-main">
              <div class="item-name">${esc(nodeIcon(t.kind, t.item))} ${esc(t.item.name)}</div>
              <div class="item-sub mono">${money(f.amount)} ${freqLabel(f.frequency)} · ${money(flowMonthly(f))}/mo${f.note ? ' · ' + esc(f.note) : ''}</div>
            </div>${itemActions('flow', f.id)}</div>`;
        }).join('')}
      </div>`).join('') || emptyList('No flows yet. Create one in Master Data → Flows, or Shift+drag (or ⇢ Connect) from an inflow on the map.')}</div>`;
  },
};

/* ------------------------------------------------------------------ */
/* Master Data page                                                    */
/* ------------------------------------------------------------------ */
function masterUsage(kind, id) {
  if (kind === 'category') return state.bills.filter(b => b.categoryId === id).length;
  if (kind === 'inflowType') return state.inflows.filter(i => i.type === id).length;
  if (kind === 'loanType') return state.loans.filter(l => l.type === id).length;
  if (kind === 'frequency') return [...state.inflows, ...state.loans, ...state.cards, ...state.bills, ...state.flows].filter(x => x.frequency === id).length;
  return 0;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const usageText = (n, w) => (n ? `Used by ${plural(n, w)}` : '<span class="muted">Not in use</span>');

const MD_SECTIONS = {
  inflows: { title: 'Inflow accounts', icon: '💼', desc: 'Income sources and bank accounts that money flows out of.', count: () => state.inflows.length },
  loans: { title: 'Loans', icon: '🏠', desc: 'Every loan you are paying off, with its balance, rate and payment schedule.', count: () => state.loans.length },
  cards: { title: 'Credit cards', icon: '💳', desc: 'Each credit card with its limit, balance, rate and repayment. Link cards to flows and analyse them in the Credit Card Manager.', count: () => state.cards.length },
  bills: { title: 'Bills', icon: '🧾', desc: 'Recurring and one-time bills, grouped by category.', count: () => state.bills.length },
  flows: { title: 'Flows', icon: '⇢', desc: 'Connect inflow accounts to the loans, credit cards, bills and accounts they pay for.', count: () => state.flows.length },
  categories: { title: 'Bill categories', icon: '🏷️', desc: 'Group bills and colour them on the network map.', count: () => state.categories.length },
  inflowTypes: { title: 'Inflow account types', icon: '🏦', desc: 'The kinds of income and bank accounts you can add.', count: () => state.inflowTypes.length },
  loanTypes: { title: 'Loan types', icon: '🏷', desc: 'The kinds of loans you can track.', count: () => state.loanTypes.length },
  frequencies: { title: 'Frequencies', icon: '🔁', desc: 'How often money moves. “Times per year” converts every amount to a monthly figure.', count: () => state.frequencies.length },
  icons: { title: 'Icon library', icon: '😀', desc: 'Emoji offered in the icon pickers for bills, categories and types.', count: () => iconLib().length },
};

const MD_GROUPS = [
  { id: 'records', title: 'Records', items: ['inflows', 'loans', 'cards', 'bills', 'flows'] },
  { id: 'reference', title: 'Reference Data', items: ['categories', 'inflowTypes', 'loanTypes', 'frequencies', 'icons'] },
];
const SECTION_FOR_KIND = { inflow: 'inflows', loan: 'loans', card: 'cards', bill: 'bills', flow: 'flows', category: 'categories',
  inflowType: 'inflowTypes', loanType: 'loanTypes', frequency: 'frequencies' };
const recordSection = name => `<div class="md-grid"><div class="md-form">${Tabs[name]('form')}</div><div class="md-records">${Tabs[name]('list')}</div></div>`;
const mdCollapsed = new Set((() => { try { return JSON.parse(localStorage.getItem('trajectoryhub.mdGroups') || '[]'); } catch { return []; } })());
function saveMdCollapsed() { try { localStorage.setItem('trajectoryhub.mdGroups', JSON.stringify([...mdCollapsed])); } catch { /* storage unavailable */ } }

const MD = {
  inflows: () => recordSection('inflows'),
  loans: () => recordSection('loans'),
  cards: () => recordSection('cards'),
  bills: () => recordSection('bills'),
  flows: () => recordSection('flows'),
  categories() {
    const e = editingItem('category');
    return `<div class="md-grid">
      <form class="card form md-form" data-form="category">
        <div class="card-title">${e.id ? 'Edit category' : 'New category'}</div>
        ${field('Category name', `<input name="name" required maxlength="40" placeholder="e.g. Pets" value="${esc(e.name)}">`)}
        ${group('Color', colorPicker(e.color || PALETTE[state.categories.length % PALETTE.length]))}
        ${group('Icon', iconPicker(e.icon || '🏷️'))}
        ${formButtons(e, 'category')}
      </form>
      <div>
        <div class="md-list">${state.categories.map(c => {
          const bills = state.bills.filter(b => b.categoryId === c.id);
          const total = bills.reduce((s, b) => s + nodeNeed('bill', b), 0);
          return `<div class="item md-item${ui.editing?.id === c.id ? ' selected' : ''}">
            <div class="item-icon" style="--c:${c.color}">${esc(c.icon)}</div>
            <div class="item-main"><div class="item-name">${esc(c.name)}</div>
              <div class="item-sub">${usageText(bills.length, 'bill')}${bills.length ? ` · <span class="mono">${money(total)}/mo</span>` : ''}</div></div>
            ${itemActions('category', c.id)}</div>`;
        }).join('') || emptyList('No categories yet.')}</div>
        <button type="button" class="btn ghost sm md-restore" data-action="restore-defaults" data-kind="category">↺ Restore missing defaults</button>
      </div></div>`;
  },
  inflowTypes() { return typeSection('inflowType', 'inflow', INFLOW_COLOR, 'account'); },
  loanTypes() { return typeSection('loanType', 'loan', LOAN_COLOR, 'loan'); },
  frequencies() {
    const e = editingItem('frequency');
    return `<div class="md-grid">
      <form class="card form md-form" data-form="frequency">
        <div class="card-title">${e.id ? 'Edit frequency' : 'New frequency'}</div>
        ${field('Name', `<input name="name" required maxlength="40" placeholder="e.g. Every 4 weeks" value="${esc(e.name)}">`)}
        ${field('Times per year', num('perYear', e.perYear, 'required max="366" placeholder="e.g. 13"'))}
        <p class="form-note">Use 0 for one-time amounts. They are shown but not counted in monthly totals.</p>
        ${formButtons(e, 'frequency')}
      </form>
      <div>
        <div class="md-table" role="table">
          <div class="md-tr md-th" role="row"><span>Frequency</span><span>Per year</span><span>× to monthly</span><span>Usage</span><span></span></div>
          ${state.frequencies.map(f => `<div class="md-tr${ui.editing?.id === f.id ? ' selected' : ''}" role="row">
            <span class="item-name">${esc(f.name)}${f.id === 'monthly' ? ' <span class="tag">base</span>' : ''}</span>
            <span class="mono">${+f.perYear}</span>
            <span class="mono">${(+f.perYear / 12).toFixed(3).replace(/\.?0+$/, '') || '0'}</span>
            <span class="item-sub">${usageText(masterUsage('frequency', f.id), 'record')}</span>
            ${itemActions('frequency', f.id)}</div>`).join('')}
        </div>
        <button type="button" class="btn ghost sm md-restore" data-action="restore-defaults" data-kind="frequency">↺ Restore missing defaults</button>
      </div></div>`;
  },
  icons() {
    const lib = iconLib();
    return `<div class="md-grid">
      <div class="card form md-form">
        <div class="card-title">Add icons</div>
        ${field('Emoji', '<input class="icon-add" maxlength="40" placeholder="Paste one or more emoji, e.g. 🐾 🎸">')}
        <div class="form-actions"><button type="button" class="btn primary" data-action="add-icon">Add to library</button></div>
        <p class="form-note">Removing an icon here doesn't change bills or types that already use it.</p>
      </div>
      <div>
        <div class="md-icons">${lib.map(i => `<button type="button" class="md-icon" data-action="remove-icon" data-icon="${esc(i)}" title="Remove ${esc(i)}">${esc(i)}<i>✕</i></button>`).join('')}</div>
        <button type="button" class="btn ghost sm md-restore" data-action="restore-defaults" data-kind="icons">↺ Restore missing defaults</button>
      </div></div>`;
  },
};
function typeSection(kind, nodeKind, color, noun) {
  const e = editingItem(kind), list = state[COLL[kind]];
  return `<div class="md-grid">
    <form class="card form md-form" data-form="${kind}">
      <div class="card-title">${e.id ? 'Edit ' : 'New '}${KIND_LABEL[kind]}</div>
      ${field('Name', `<input name="name" required maxlength="50" placeholder="${nodeKind === 'inflow' ? 'e.g. Brokerage Account' : 'e.g. Solar Panel Loan'}" value="${esc(e.name)}">`)}
      ${group('Icon', iconPicker(e.icon || (nodeKind === 'inflow' ? '💰' : '📄')))}
      ${nodeKind === 'inflow' ? `<label class="check"><input type="checkbox" name="investment"${e.id ? (isInvestType(e) ? ' checked' : '') : ''}> Counts as investment</label>
      <p class="form-note">Balances of accounts with this type are totalled under <b>Investments</b> instead of <b>Cash in Hand</b>.</p>` : ''}
      ${formButtons(e, kind)}
    </form>
    <div>
      <div class="md-list">${list.map(t => `<div class="item md-item${ui.editing?.id === t.id ? ' selected' : ''}">
        <div class="item-icon${nodeKind === 'loan' ? ' hex' : ''}" style="--c:${color}">${esc(t.icon)}</div>
        <div class="item-main"><div class="item-name">${esc(t.name)}</div>
          <div class="item-sub">${usageText(masterUsage(kind, t.id), noun)}${nodeKind === 'inflow' && isInvestType(t) ? ' · <span class="tag">investment</span>' : ''}</div></div>
        ${itemActions(kind, t.id)}</div>`).join('') || emptyList('Nothing here yet.')}</div>
      <button type="button" class="btn ghost sm md-restore" data-action="restore-defaults" data-kind="${kind}">↺ Restore missing defaults</button>
    </div></div>`;
}
function renderMaster() {
  if (!state) return;
  if (!MD_SECTIONS[ui.md]) ui.md = 'inflows';
  const chevron = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.5 10 12.5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  $('#mdNav').innerHTML = `<div class="md-nav-title">Master Data</div>` + MD_GROUPS.map(g => {
    const collapsed = mdCollapsed.has(g.id), hasActive = g.items.includes(ui.md);
    return `<div class="md-group${collapsed ? ' collapsed' : ''}${hasActive ? ' has-active' : ''}">
      <button type="button" class="md-group-head" data-group="${g.id}" aria-expanded="${!collapsed}" aria-controls="mdg-${g.id}">
        <span>${g.title}</span><i class="md-group-dot" aria-hidden="true"></i>${chevron}</button>
      <div class="md-group-items" id="mdg-${g.id}"><div>${g.items.map(k => { const s = MD_SECTIONS[k];
        return `<a href="#/master/${k}" class="md-link${k === ui.md ? ' active' : ''}"${collapsed ? ' tabindex="-1"' : ''}><span class="md-link-icon">${s.icon}</span><span class="md-link-name">${s.title}</span><span class="md-count">${s.count()}</span></a>`; }).join('')}</div></div>
    </div>`;
  }).join('');
  const s = MD_SECTIONS[ui.md];
  const active = $('#mdNav .md-link.active');
  if (active && isMobile()) active.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('#mdBody').innerHTML = `<div class="md-wrap"><header class="md-header"><h2>${s.icon} ${s.title}</h2><p>${s.desc}</p></header>${MD[ui.md]()}</div>`;
}
function toggleMdGroup(id) {
  if (mdCollapsed.has(id)) mdCollapsed.delete(id); else mdCollapsed.add(id);
  saveMdCollapsed();
  const head = $(`#mdNav .md-group-head[data-group="${id}"]`); if (!head) return;
  const g = head.parentElement, collapsed = mdCollapsed.has(id);
  g.classList.toggle('collapsed', collapsed);
  head.setAttribute('aria-expanded', String(!collapsed));
  $$('.md-link', g).forEach(l => (collapsed ? l.setAttribute('tabindex', '-1') : l.removeAttribute('tabindex')));
}
// Navigate to a Master Data section, optionally opening a record for editing or a pre-filled flow
function goMaster(section, { editing = null, flowDraft = null } = {}) {
  ui.nextEdit = { editing, flowDraft };
  const hash = '#/master/' + section;
  if (location.hash === hash) route(); else location.hash = hash;
}
function restoreDefaults(kind) {
  let added = 0;
  if (kind === 'icons') {
    const lib = iconLib();
    const next = [...lib, ...DEFAULT_ICONS.filter(i => !lib.includes(i))];
    added = next.length - lib.length;
    state.settings.icons = next;
    persist(() => Store.saveSettings(state.settings));
  } else {
    const coll = COLL[kind];
    const defaults = kind === 'category' ? defaultCategories() : kind === 'frequency' ? seedFrequencies()
      : seedTypes(kind === 'inflowType' ? DEFAULT_INFLOW_TYPES : DEFAULT_LOAN_TYPES);
    const have = new Set(state[coll].map(x => (kind === 'category' ? x.name.toLowerCase() : x.id)));
    const missing = defaults.filter(d => !have.has(kind === 'category' ? d.name.toLowerCase() : d.id));
    state[coll].push(...missing);
    added = missing.length;
    if (added) persist(() => Store.put(coll, missing));
  }
  toast(added ? `Restored ${plural(added, 'item')}` : 'Nothing missing — all defaults are present');
  renderAll({ graph: false });
}
function addIcons(text) {
  const seg = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(s => s.segment) : [...text];
  const found = seg.map(s => s.trim()).filter(s => s && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s));
  const lib = iconLib();
  const fresh = [...new Set(found)].filter(i => !lib.includes(i));
  if (!fresh.length) return toast(found.length ? 'Those icons are already in the library' : 'Paste at least one emoji', 'error');
  state.settings.icons = [...lib, ...fresh];
  persist(() => Store.saveSettings(state.settings));
  toast(`Added ${plural(fresh.length, 'icon')}`);
  renderMaster();
}
function removeIcon(icon) {
  const lib = iconLib();
  if (lib.length <= 1) return toast('Keep at least one icon', 'error');
  state.settings.icons = lib.filter(i => i !== icon);
  persist(() => Store.saveSettings(state.settings));
  renderMaster();
}

/* ------------------------------------------------------------------ */
/* Page routing                                                        */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Loan Manager: fortnightly projections & amortization                */
/* ------------------------------------------------------------------ */
// Every loan is projected on a fortnightly basis (26 repayments a year). Interest is
// charged daily: balance × rate ÷ 365 × 14 days. Each repayment uses the rate in effect
// on its date, so planned rate changes (saved on the loan as rateChanges) can alter any
// repayment from that date on.
const FN_DAYS = 14, MAX_FN = 26 * 50;
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtD = (d, o = { day: 'numeric', month: 'short', year: 'numeric' }) => (d ? d.toLocaleDateString(undefined, o) : '—');
const fmtPct = (v, dp = 2) => `${(+v || 0).toFixed(dp)}%`;
const fmtDur = n => {                       // n fortnights → "3 y 4 m"
  const m = Math.round(n * FN_DAYS / 30.4375), y = Math.floor(m / 12), r = m % 12;
  return n <= 0 ? '0 m' : `${y ? y + ' y ' : ''}${r || !y ? r + ' m' : ''}`.trim();
};
const lmLoans = () => state.loans;
const lmUi = () => (ui.lm ||= { sel: null, extra: 0, lump: 0, lumpDate: '', offset: 0, shock: 0, basis: 'equiv', budget: 0 });

function fortnightlyPayment(l, basis = 'equiv') {
  if (l._fn) return l._fn;
  const per = freqOf(l.frequency).perYear;
  if (!per || !(+l.payment > 0)) return 0;
  if (per === 26) return +l.payment;
  const yearly = +l.payment * per;
  return basis === 'half' ? yearly / 12 / 2 : yearly / 26;
}
function firstFortnight(l) {
  const today = todayDate(), a = parseYMD(l.firstDue);
  if (a) return a >= today ? a : addDays(a, Math.ceil(dayDiff(a, today) / FN_DAYS) * FN_DAYS);
  if (+l.dueDay) {
    const d = atDay(today.getFullYear(), today.getMonth(), +l.dueDay);
    return d >= today ? d : atDay(today.getFullYear(), today.getMonth() + 1, +l.dueDay);
  }
  return addDays(today, FN_DAYS);
}
function rateChangesOf(l) {
  return (l.rateChanges || []).map(c => ({ date: c.date, d: parseYMD(c.date), rate: +c.rate }))
    .filter(c => c.d && Number.isFinite(c.rate)).sort((p, q) => p.d - q.d);
}
function plannedRateAt(l, changes, d) {
  let r = +l.rate || 0;
  for (const c of changes) { if (c.d <= d) r = c.rate; else break; }
  return r;
}
const lmMissing = l => [!(+l.balance > 0) && 'balance', (l.rate == null || l.rate === '') && 'interest rate', !(fortnightlyPayment(l) > 0) && 'repayment'].filter(Boolean);
const projectable = l => !lmMissing(l).length;
// card minimum repayment: the greater of pct% of the balance or $25 a month, as a fortnightly amount
const cmMinFn = (bal, pct = 2) => Math.min(bal, Math.max(25, bal * pct / 100) * 12 / 26);

// one loan, payment by payment
function amortize(l, o = {}) {
  const start = o.start || firstFortnight(l);
  const changes = o.noChanges ? [] : rateChangesOf(l);
  const shock = +o.shock || 0, extra = Math.max(0, +o.extra || 0), offset = Math.max(0, +o.offset || 0);
  // cards: spend = new purchases each fortnight, minPct = pay only the minimum,
  // promoMonths/promoRate/fee = balance transfer
  const spend = Math.max(0, +o.spend || 0), fee = Math.max(0, +o.fee || 0);
  const useMin = o.minPct > 0 && !(+o.payment > 0);
  const pay = useMin ? cmMinFn((+l.balance || 0) + fee, o.minPct) : (o.payment ?? fortnightlyPayment(l, o.basis));
  const promoEnd = o.promoMonths > 0 ? new Date(start.getFullYear(), start.getMonth() + +o.promoMonths, start.getDate()) : null;
  const lumpAmt = Math.max(0, +o.lump || 0), lumpD = parseYMD(o.lumpDate) || start;
  let bal = (+l.balance || 0) + fee, cum = 0, paid = 0, lumpLeft = lumpAmt > 0, prev = null;
  const rows = [];
  for (let n = 1; bal > 0.005 && n <= MAX_FN; n++) {
    const date = addDays(start, (n - 1) * FN_DAYS);
    const planned = plannedRateAt(l, changes, date), promo = !!promoEnd && date < promoEnd;
    const rate = promo ? Math.max(0, +o.promoRate || 0) : Math.max(0, planned + shock);
    const opening = bal;
    bal += spend;
    const interest = Math.max(0, bal - offset) * rate / 100 * FN_DAYS / 365;
    const due = useMin ? cmMinFn(bal + interest, o.minPct) : pay;
    let ex = extra;
    if (lumpLeft && date >= lumpD) { ex += lumpAmt; lumpLeft = false; }
    let principal = due + ex - interest;
    if (principal > bal) principal = bal;
    const cash = principal + interest;
    const exUsed = Math.max(0, cash - due);
    bal = Math.max(0, bal - principal); cum += interest; paid += cash;
    rows.push({ n, date, planned, rate, promo, changed: prev !== null && planned !== prev, opening, spend, interest, principal,
      payment: cash - exUsed, extra: exUsed, cash, closing: bal, cum });
    prev = planned;
  }
  const last = rows[rows.length - 1];
  return { rows, pay, start, never: bal > 0.005, payoff: last?.date || null, n: rows.length, interest: cum, paid, fee };
}
// smallest fortnightly repayment that still finishes within `n` repayments
function paymentForTerm(l, o, n) {
  let lo = 0, hi = Math.max(+l.balance || 0, 1) * 1.2 + (+o.spend || 0) * 2 + (+o.fee || 0);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2, r = amortize(l, { ...o, payment: mid });
    if (!r.never && r.n <= n) hi = mid; else lo = mid;
  }
  return hi;
}
// all loans together: avalanche / snowball roll freed repayments (plus a budget) onto a target loan
function strategySim(loans, budget, mode) {
  const L = loans.map(l => ({ l, bal: +l.balance, min: fortnightlyPayment(l), ch: rateChangesOf(l), start: firstFortnight(l), done: null }));
  if (!L.length) return null;
  const t0 = new Date(Math.min(...loans.map(l => +firstFortnight(l))));
  let interest = 0, k = 0;
  for (; k < MAX_FN && L.some(x => x.bal > 0.005); k++) {
    const date = addDays(t0, k * FN_DAYS);
    const started = x => date >= addDays(x.start, -(FN_DAYS - 1));
    let avail = L.reduce((s, x) => s + (started(x) ? x.min : 0), mode === 'minimum' ? 0 : budget);
    for (const x of L) {
      if (x.bal <= 0.005 || !started(x)) continue;   // each loan starts on its own next repayment
      const i = x.bal * plannedRateAt(x.l, x.ch, date) / 100 * FN_DAYS / 365;
      interest += i; x.bal += i;
      const p = Math.min(x.min, x.bal); x.bal -= p; avail -= p;
      if (x.bal <= 0.005 && !x.done) x.done = date;
    }
    if (mode === 'minimum') continue;
    const live = L.filter(x => x.bal > 0.005 && started(x)).sort(mode === 'avalanche'
      ? (p, q) => plannedRateAt(q.l, q.ch, date) - plannedRateAt(p.l, p.ch, date) || p.bal - q.bal
      : (p, q) => p.bal - q.bal);
    for (const x of live) {
      if (avail <= 0.005) break;
      const p = Math.min(avail, x.bal); x.bal -= p; avail -= p;
      if (x.bal <= 0.005 && !x.done) x.done = date;
    }
  }
  const never = L.some(x => x.bal > 0.005);
  return { interest, never, debtFree: never ? null : new Date(Math.max(...L.map(x => +x.done))),
    order: [...L].sort((p, q) => (p.done || Infinity) - (q.done || Infinity)).map(x => ({ name: x.l.name, done: x.done })) };
}

/* ---- persistence of planned rate changes ---- */
const collOf = l => (state.cards.includes(l) ? 'cards' : 'loans');
function setRateChange(l, iso, rate) {
  if (!Number.isFinite(rate) || rate < 0 || rate > 60) return toast('Enter a rate between 0 and 60%', 'error');
  const keep = (l.rateChanges || []).filter(c => c.date !== iso);
  const before = plannedRateAt(l, rateChangesOf({ ...l, rateChanges: keep }), addDays(parseYMD(iso), -1));
  if (Math.abs(before - rate) > 1e-9) keep.push({ date: iso, rate: Math.round(rate * 1000) / 1000 });
  l.rateChanges = keep.sort((p, q) => p.date.localeCompare(q.date));
  persist(() => Store.put(collOf(l), l));
  toast(`Rate from ${fmtD(parseYMD(iso))} set to ${fmtPct(rate)}`);
  logActivity('📈', `Rate on "${l.name}" from ${fmtD(parseYMD(iso))} set to ${fmtPct(rate)}`, collOf(l) === 'cards' ? '#/cards' : '#/loans');
  refreshLoanManager();
}
// re-render the whole page (totals, table, strategies) but keep the scroll position and open years
function refreshLoanManager() {
  ui.lmOpenYears = $$('#lmSched details[open]').map(d => +d.dataset.y);
  const box = $('#tools'), top = box.scrollTop;
  (ui.page === 'cards' ? renderCardManager : renderLoanManager)();
  box.scrollTop = top;
}
function removeRateChange(l, iso) {
  l.rateChanges = (l.rateChanges || []).filter(c => c.date !== iso);
  persist(() => Store.put(collOf(l), l));
  refreshLoanManager();
}

/* ---- small d3 chart kit ---- */
function chartFrame(el, height, right = 0) {
  el.innerHTML = '';
  const W = Math.max(300, Math.round(el.clientWidth || 600)), H = height;
  const m = { t: 12, r: 12 + right, b: 26, l: 58 };
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', '100%').attr('height', H);
  return { svg, W, H, m, iw: W - m.l - m.r, ih: H - m.t - m.b };
}
function chartAxes(f, x, y, y2, xFmt) {
  const g = f.svg.append('g').attr('class', 'lm-axis');
  const xa = d3.axisBottom(x).ticks(Math.max(2, Math.floor(f.iw / 90))).tickSizeOuter(0);
  if (xFmt) xa.tickFormat(xFmt);
  g.append('g').attr('transform', `translate(0,${f.H - f.m.b})`).call(xa);
  g.append('g').attr('transform', `translate(${f.m.l},0)`)
    .call(d3.axisLeft(y).ticks(5).tickFormat(v => money(v, true)).tickSize(-f.iw))
    .call(s => s.select('.domain').remove()).call(s => s.selectAll('.tick line').attr('class', 'lm-grid'));
  if (y2) g.append('g').attr('transform', `translate(${f.W - f.m.r},0)`)
    .call(d3.axisRight(y2).ticks(4).tickFormat(v => v.toFixed(1) + '%')).call(s => s.select('.domain').remove());
}
function chartHover(el, f, xPos, data, html, step) {
  let tip = el.querySelector('.lm-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'lm-tip'; el.appendChild(tip); }
  const rule = f.svg.append('line').attr('class', 'lm-rule').attr('y1', f.m.t).attr('y2', f.H - f.m.b).style('opacity', 0);
  f.svg.append('rect').attr('x', f.m.l).attr('y', f.m.t).attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent')
    .on('pointermove', ev => {
      const [mx] = d3.pointer(ev);
      const i = step(mx), d = data[i]; if (!d) return;
      const px = xPos(d);
      rule.attr('x1', px).attr('x2', px).style('opacity', 1);
      tip.innerHTML = html(d); tip.style.opacity = 1;
      const w = el.clientWidth, left = px / f.W * w;
      tip.style.left = (left + tip.offsetWidth + 16 > w ? left - tip.offsetWidth - 12 : left + 12) + 'px';
    })
    .on('pointerleave', () => { rule.style('opacity', 0); tip.style.opacity = 0; });
}
const tipRow = (color, label, val) => `<div class="lm-tip-row"><i style="background:${color}"></i><span>${label}</span><b>${val}</b></div>`;

function drawDebtStack(el, projs) {
  const today = todayDate();
  const end = new Date(Math.max(...projs.map(p => +(p.r.payoff || today))));
  const pts = [];
  for (let d = today; d <= addDays(end, 28); d = addDays(d, 28)) pts.push(d);
  const keys = projs.map(p => p.l.id);
  const data = pts.map(date => {
    const o = { date };
    for (const p of projs) {
      const rows = p.r.rows; let b = +p.l.balance;
      for (let i = 0; i < rows.length && rows[i].date <= date; i++) b = rows[i].closing;
      o[p.l.id] = rows.length && date > rows[rows.length - 1].date ? 0 : b;
    }
    return o;
  });
  const colors = projs.map((p, i) => PALETTE[i % PALETTE.length]);
  const f = chartFrame(el, 250);
  const x = d3.scaleTime().domain([today, pts[pts.length - 1]]).range([f.m.l, f.W - f.m.r]);
  const stack = d3.stack().keys(keys)(data);
  const y = d3.scaleLinear().domain([0, d3.max(stack[stack.length - 1], d => d[1]) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  chartAxes(f, x, y);
  f.svg.append('g').selectAll('path').data(stack).join('path')
    .attr('fill', (d, i) => colors[i]).attr('fill-opacity', .42).attr('stroke', (d, i) => colors[i]).attr('stroke-width', 1.4)
    .attr('d', d3.area().x(d => x(d.data.date)).y0(d => y(d[0])).y1(d => y(d[1])).curve(d3.curveMonotoneX));
  const bis = d3.bisector(d => d.date).center;
  chartHover(el, f, d => x(d.date), data, d => `<div class="lm-tip-h">${fmtD(d.date)}</div>`
    + projs.map((p, i) => tipRow(colors[i], esc(p.l.name), money(d[p.l.id], true))).join('')
    + `<div class="lm-tip-row total"><span>Total debt</span><b>${money(keys.reduce((s, k) => s + d[k], 0), true)}</b></div>`,
    mx => bis(data, x.invert(mx)));
  return colors;
}
function drawLoanLines(el, base, scen) {
  const n = Math.max(base.rows.length, scen.rows.length);
  const data = [{ date: scen.start, base: +base.rows[0]?.opening || 0, scen: +scen.rows[0]?.opening || 0, rate: scen.rows[0]?.rate ?? 0 }];
  for (let i = 0; i < n; i++) {
    const b = base.rows[i], s = scen.rows[i];
    data.push({ date: (s || b).date, base: b ? b.closing : 0, scen: s ? s.closing : 0, rate: s ? s.rate : null, row: s });
  }
  const f = chartFrame(el, 260, 34);
  const x = d3.scaleTime().domain(d3.extent(data, d => d.date)).range([f.m.l, f.W - f.m.r]);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => Math.max(d.base, d.scen)) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  const rates = data.filter(d => d.rate != null).map(d => d.rate);
  const rMin = Math.min(...rates), rMax = Math.max(...rates);
  const y2 = d3.scaleLinear().domain([Math.max(0, rMin - 1), rMax + 1]).range([f.H - f.m.b, f.m.t]);
  chartAxes(f, x, y, y2);
  const line = (k) => d3.line().defined(d => d[k] != null).x(d => x(d.date)).y(d => y(d[k]));
  f.svg.append('path').attr('class', 'lm-line base').attr('d', line('base')(data));
  f.svg.append('path').attr('class', 'lm-area').attr('d', d3.area().x(d => x(d.date)).y0(y(0)).y1(d => y(d.scen))(data));
  f.svg.append('path').attr('class', 'lm-line scen').attr('d', line('scen')(data));
  f.svg.append('path').attr('class', 'lm-line rate')
    .attr('d', d3.line().defined(d => d.rate != null).x(d => x(d.date)).y(d => y2(d.rate)).curve(d3.curveStepAfter)(data));
  const bis = d3.bisector(d => d.date).center;
  chartHover(el, f, d => x(d.date), data, d => `<div class="lm-tip-h">${fmtD(d.date)}${d.row ? ` · repayment ${d.row.n}` : ''}</div>`
    + tipRow('var(--accent)', 'Scenario balance', money(d.scen))
    + tipRow('var(--muted)', 'Baseline balance', money(d.base))
    + (d.rate != null ? tipRow('var(--warn)', 'Interest rate', fmtPct(d.rate)) : '')
    + (d.row ? tipRow('var(--loan)', 'Interest this fortnight', money(d.row.interest)) : ''),
    mx => bis(data, x.invert(mx)));
}
function drawYearBars(el, rows) {
  const by = new Map();
  for (const r of rows) {
    const y = r.date.getFullYear(), o = by.get(y) || { year: y, interest: 0, principal: 0 };
    o.interest += r.interest; o.principal += Math.max(0, r.principal); by.set(y, o);
  }
  const data = [...by.values()];
  const f = chartFrame(el, 240);
  const x = d3.scaleBand().domain(data.map(d => d.year)).range([f.m.l, f.W - f.m.r]).padding(.18);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.interest + d.principal) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  const every = Math.ceil(data.length / Math.max(2, Math.floor(f.iw / 46)));
  chartAxes(f, x, y, null, (v, i) => (i % every ? '' : v));
  const g = f.svg.append('g');
  g.selectAll('.p').data(data).join('rect').attr('class', 'lm-bar principal')
    .attr('x', d => x(d.year)).attr('width', x.bandwidth()).attr('y', d => y(d.principal)).attr('height', d => y(0) - y(d.principal));
  g.selectAll('.i').data(data).join('rect').attr('class', 'lm-bar interest')
    .attr('x', d => x(d.year)).attr('width', x.bandwidth()).attr('y', d => y(d.principal + d.interest)).attr('height', d => y(0) - y(d.interest));
  chartHover(el, f, d => x(d.year) + x.bandwidth() / 2, data, d => `<div class="lm-tip-h">${d.year}</div>`
    + tipRow('var(--good)', 'Principal', money(d.principal)) + tipRow('var(--loan)', 'Interest', money(d.interest))
    + `<div class="lm-tip-row total"><span>Paid</span><b>${money(d.principal + d.interest)}</b></div>`,
    mx => Math.max(0, Math.min(data.length - 1, Math.floor((mx - f.m.l) / (f.iw / data.length)))));
}

/* ---- page ---- */
const kpi = (label, value, sub = '', cls = '') =>
  `<div class="lm-kpi ${cls}"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;

function renderLoanManager() {
  const el = $('#tools'); if (!el || !state) return;
  const loans = lmLoans(), U = lmUi();
  const ok = loans.filter(projectable), bad = loans.filter(l => !projectable(l));
  if (!loans.length) {
    el.innerHTML = `<div class="tool-empty"><div class="tool-ico">🏦</div><h2>Loan Manager</h2>
      <p>Add your loans in Master Data (balance, interest rate and repayment) to see fortnightly projections and amortization schedules.</p>
      <a class="btn primary" href="#/master/loans">＋ Add a loan</a></div>`;
    return;
  }
  if (!ok.find(l => l.id === U.sel)) U.sel = ok[0]?.id || null;
  const projs = ok.map(l => ({ l, r: amortize(l) }));
  const owed = loans.reduce((s, l) => s + (+l.balance || 0), 0);
  const fortnightly = ok.reduce((s, l) => s + fortnightlyPayment(l), 0);
  const wRate = ok.reduce((s, l) => s + (+l.balance) * plannedRateAt(l, rateChangesOf(l), todayDate()), 0) / (ok.reduce((s, l) => s + (+l.balance), 0) || 1);
  const totInt = projs.reduce((s, p) => s + p.r.interest, 0);
  const anyNever = projs.some(p => p.r.never);
  const debtFree = anyNever ? null : new Date(Math.max(...projs.map(p => +p.r.payoff)));
  const next = projs.map(p => p.r.rows[0] && { l: p.l, row: p.r.rows[0] }).filter(Boolean).sort((p, q) => p.row.date - q.row.date)[0];
  const thisFn = projs.reduce((s, p) => s + (p.r.rows[0]?.interest || 0), 0);

  el.innerHTML = `<div class="lm">
    <header class="lm-head">
      <div><h2>🏦 Loan Manager</h2>
      <p>Projections assume <b>fortnightly repayments</b> (26 a year) with interest charged daily (rate ÷ 365 × 14 days), using each loan's balance, rate and repayment from Master Data. Planned rate changes apply from the repayment they're set on.${state.cards.length ? ` Credit cards are in the <a href="#/cards">Credit Card Manager</a>.` : ''}</p></div>
      <a class="btn ghost sm" href="#/master/loans">✎ Add or edit loans</a>
    </header>
    <section class="lm-kpis">
      ${kpi('Total owed', money(owed), `${loans.length} loan${loans.length === 1 ? '' : 's'}`)}
      ${kpi('Repayments / fortnight', money(fortnightly), `${money(fortnightly * 26 / 12, true)} a month equivalent`)}
      ${kpi('Weighted interest rate', fmtPct(wRate), `${money(thisFn)} interest this fortnight`, 'warn')}
      ${kpi('Interest still to pay', money(totInt), `total repaid ${money(owed + totInt, true)}`, 'bad')}
      ${kpi('Debt-free date', debtFree ? fmtD(debtFree, { month: 'short', year: 'numeric' }) : 'Never', debtFree ? `in ${fmtDur(Math.max(...projs.map(p => p.r.n)))}` : 'a repayment doesn\'t cover its interest', debtFree ? 'good' : 'bad')}
      ${next ? kpi('Next repayment', money(next.row.cash), `${esc(next.l.name)} · ${fmtD(next.row.date, { weekday: 'short', day: 'numeric', month: 'short' })}`) : ''}
    </section>
    ${ok.length ? `<div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Debt balance projection</h3><span class="lm-legend" id="lmStackLegend"></span></div>
        <div class="lm-chart" id="lmChartAll"></div></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>Payoff strategies</h3></div>
        <label class="lm-inline">Extra each fortnight across all loans
          <input id="lmBudget" type="number" inputmode="decimal" min="0" step="10" value="${U.budget || ''}" placeholder="0"></label>
        <div id="lmStrat"></div></section>
    </div>` : ''}
    <section class="card lm-card"><div class="lm-card-h"><h3>Loans at a glance</h3><small class="muted">Click a loan for its projections and schedule</small></div>
      <div class="lm-table-wrap"><table class="lm-table lm-glance">
        <thead><tr><th>Loan</th><th>Balance</th><th>Rate</th><th>Per fortnight</th><th>Next repayment</th><th>Payoff</th><th>Left</th><th>Interest to go</th><th>Share of debt</th></tr></thead>
        <tbody>${projs.map(({ l, r }) => `<tr class="${l.id === U.sel ? 'sel' : ''}" data-lm-sel="${l.id}" tabindex="0">
          <td><span class="lm-name">${esc(typeRec('loan', l.type).icon)} ${esc(l.name)}</span><small>${esc(typeRec('loan', l.type).name)}${l.lender ? ' · ' + esc(l.lender) : ''}</small></td>
          <td class="num">${money(l.balance)}</td><td class="num">${fmtPct(plannedRateAt(l, rateChangesOf(l), todayDate()))}${(l.rateChanges || []).length ? ' <span class="lm-flag" title="Has planned rate changes">⇅</span>' : ''}</td>
          <td class="num">${money(r.pay)}</td><td>${fmtD(r.rows[0]?.date, { day: 'numeric', month: 'short' })}</td>
          <td>${r.never ? '<b class="txt-bad">Never</b>' : fmtD(r.payoff, { month: 'short', year: 'numeric' })}</td>
          <td>${r.never ? '—' : `${r.n} · ${fmtDur(r.n)}`}</td><td class="num">${r.never ? '—' : money(r.interest)}</td>
          <td><div class="lm-share"><i style="width:${(+l.balance / owed * 100).toFixed(1)}%"></i></div><small>${(+l.balance / owed * 100).toFixed(0)}%</small></td>
        </tr>`).join('')}
        ${bad.map(l => `<tr class="lm-bad"><td><span class="lm-name">${esc(typeRec('loan', l.type).icon)} ${esc(l.name)}</span></td>
          <td colspan="7">Can't project yet: missing ${lmMissing(l).join(', ')}.</td>
          <td><button type="button" class="btn ghost sm" data-lm-edit="${l.id}">✎ Fix in Master Data</button></td></tr>`).join('')}
        </tbody></table></div>
    </section>
    ${ok.length ? `<section class="card lm-card lm-detail" id="lmDetail">
      <div class="lm-pick" id="lmPick">${ok.map(l => `<button type="button" class="chip${l.id === U.sel ? ' active' : ''}" data-lm-sel="${l.id}" style="--c:var(--loan)">${esc(typeRec('loan', l.type).icon)} ${esc(l.name)}</button>`).join('')}</div>
      <div class="lm-controls" id="lmControls"></div>
      <div id="lmResults"></div>
    </section>` : ''}
  </div>`;
  if (ok.length) {
    const colors = drawDebtStack($('#lmChartAll'), projs);
    $('#lmStackLegend').innerHTML = projs.map((p, i) => `<span><i style="background:${colors[i]}"></i>${esc(p.l.name)}</span>`).join('');
    renderLmStrategy();
    renderLmDetail(true);
  }
}
function renderLmStrategy() {
  const box = $('#lmStrat'); if (!box) return;
  const ok = lmLoans().filter(projectable), b = +lmUi().budget || 0;
  const res = ['minimum', 'avalanche', 'snowball'].map(m => ({ m, r: strategySim(ok, b, m) }));
  const base = res[0].r;
  const label = { minimum: 'Repayments only', avalanche: 'Avalanche (highest rate first)', snowball: 'Snowball (smallest balance first)' };
  const best = res.filter(x => !x.r.never).sort((p, q) => p.r.interest - q.r.interest)[0];
  box.innerHTML = `<div class="lm-strats">${res.map(({ m, r }) => `<div class="lm-strat${best && best.m === m && m !== 'minimum' ? ' best' : ''}">
      <div class="lm-strat-h">${label[m]}${best && best.m === m && m !== 'minimum' ? ' <span class="tag">lowest interest</span>' : ''}</div>
      <div class="lm-strat-v"><span>Debt-free</span><b>${r.never ? 'Never' : fmtD(r.debtFree, { month: 'short', year: 'numeric' })}</b></div>
      <div class="lm-strat-v"><span>Total interest</span><b>${money(r.interest)}</b></div>
      ${m !== 'minimum' && !r.never && !base.never ? `<div class="lm-strat-v save"><span>vs repayments only</span><b>${money(base.interest - r.interest)} saved · ${fmtDur(Math.round(dayDiff(r.debtFree, base.debtFree) / FN_DAYS))} sooner</b></div>` : ''}
      ${m !== 'minimum' ? `<ol class="lm-order">${r.order.map(o => `<li>${esc(o.name)} <small>${o.done ? fmtD(o.done, { month: 'short', year: 'numeric' }) : 'never'}</small></li>`).join('')}</ol>` : ''}
    </div>`).join('')}</div>
    <p class="form-note">Avalanche and snowball keep paying the same total each fortnight: when a loan is cleared, its repayment rolls onto the next target, plus any extra above.</p>`;
}
function lmScenario() {
  const U = lmUi();
  return { extra: U.extra, lump: U.lump, lumpDate: U.lumpDate, offset: U.offset, shock: U.shock, basis: U.basis };
}
function renderLmControls() {
  const box = $('#lmControls'); if (!box) return;
  const U = lmUi(), l = state.loans.find(x => x.id === U.sel); if (!l) return;
  const per = freqOf(l.frequency).perYear, showBasis = per && per !== 26;
  box.innerHTML = `<div class="lm-ctl-grid">
    <label class="field"><span>Extra repayment each fortnight</span><input data-lm="extra" type="number" inputmode="decimal" min="0" step="10" value="${U.extra || ''}" placeholder="0"></label>
    <label class="field"><span>One-off lump sum</span><input data-lm="lump" type="number" inputmode="decimal" min="0" step="100" value="${U.lump || ''}" placeholder="0"></label>
    <label class="field"><span>Lump sum date</span><input data-lm="lumpDate" type="date" value="${esc(U.lumpDate)}"></label>
    <label class="field"><span>Offset account balance</span><input data-lm="offset" type="number" inputmode="decimal" min="0" step="100" value="${U.offset || ''}" placeholder="0"></label>
    <label class="field lm-shock"><span>Rate stress test <b id="lmShockOut">${U.shock > 0 ? '+' : ''}${(+U.shock).toFixed(2)}%</b></span>
      <input data-lm="shock" type="range" min="-2" max="5" step="0.25" value="${U.shock}"></label>
    ${showBasis ? `<div class="field"><span>Fortnightly amount from the ${esc(freqLabel(l.frequency))} repayment</span>
      <div class="seg" role="group">
        <button type="button" data-lm-basis="equiv" class="${U.basis === 'equiv' ? 'active' : ''}">Equivalent · ${money(fortnightlyPayment(l, 'equiv'))}</button>
        <button type="button" data-lm-basis="half" class="${U.basis === 'half' ? 'active' : ''}">Half-monthly · ${money(fortnightlyPayment(l, 'half'))}</button>
      </div></div>` : ''}
    <div class="lm-ctl-actions"><button type="button" class="btn ghost sm" data-lm-reset>↺ Reset scenario</button></div>
  </div>`;
}
function renderLmDetail(withControls = false) {
  const box = $('#lmResults'); if (!box) return;
  const U = lmUi(), l = state.loans.find(x => x.id === U.sel); if (!l) return;
  if (withControls || !$('#lmControls').children.length) renderLmControls();
  const openYears = new Set([...$$('#lmSched details[open]').map(d => +d.dataset.y), ...(ui.lmOpenYears || [])]);
  ui.lmOpenYears = null;
  const sc = lmScenario();
  const base = amortize(l), scen = amortize(l, sc);
  const changes = rateChangesOf(l), first = scen.rows[0];
  const diffInt = base.interest - scen.interest, diffN = base.n - scen.n;
  const scenOn = sc.extra || sc.lump || sc.offset || sc.shock || sc.basis !== 'equiv';
  // projections
  const per = freqOf(l.frequency).perYear;
  const half = per && per !== 26 && sc.basis === 'equiv' ? amortize(l, { ...sc, basis: 'half' }) : null;
  const plus100 = amortize(l, { ...sc, extra: (+sc.extra || 0) + 100 });
  const up1 = amortize(l, { ...sc, shock: (+sc.shock || 0) + 1 });
  const keep1 = !scen.never ? paymentForTerm(l, { ...sc, shock: (+sc.shock || 0) + 1, extra: 0, lump: 0 }, scen.n) : null;
  const stress = [-1, -0.5, 0, 0.5, 1, 2, 3].map(s => {
    const r = amortize(l, { ...sc, shock: s });
    return { s, r, need: base.never ? null : paymentForTerm(l, { ...sc, shock: s, extra: 0, lump: 0 }, base.n) };
  });
  const extras = [0, 50, 100, 250, 500, 1000].map(e => ({ e, r: amortize(l, { ...sc, extra: e }) }));
  const byYear = new Map();
  for (const r of scen.rows) { const y = r.date.getFullYear(); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(r); }
  const firstYear = scen.rows[0]?.date.getFullYear();
  if (!openYears.size && firstYear) openYears.add(firstYear);
  const shockNote = sc.shock ? ` <span class="lm-flag">stress ${sc.shock > 0 ? '+' : ''}${(+sc.shock).toFixed(2)}% applied</span>` : '';

  box.innerHTML = `
    <section class="lm-kpis small">
      ${kpi('Payoff date', scen.never ? 'Never' : fmtD(scen.payoff, { month: 'short', year: 'numeric' }), scen.never ? 'repayment doesn\'t cover the interest' : `${scen.n} repayments · ${fmtDur(scen.n)}`, scen.never ? 'bad' : 'good')}
      ${kpi('Interest to pay', scen.never ? '—' : money(scen.interest), scen.never ? '' : `total repaid ${money(scen.paid, true)}`, 'bad')}
      ${kpi('Repayment / fortnight', money(scen.pay + (+sc.extra || 0)), sc.extra ? `${money(scen.pay)} + ${money(sc.extra)} extra` : `${money(scen.pay * 26 / 12, true)} a month equivalent`)}
      ${kpi('Next repayment', first ? money(first.cash) : '—', first ? `${fmtD(first.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${money(first.interest)} interest, ${money(first.principal)} principal` : '')}
      ${kpi('Rate now', fmtPct(first?.rate ?? l.rate), changes.length ? `${changes.length} planned change${changes.length === 1 ? '' : 's'}` : 'no planned changes', 'warn')}
      ${scenOn && !scen.never && !base.never ? kpi('Scenario vs baseline', `${diffInt >= 0 ? 'saves' : 'costs'} ${money(Math.abs(diffInt), true)}`, `${diffN >= 0 ? fmtDur(diffN) + ' sooner' : fmtDur(-diffN) + ' later'}`, diffInt >= 0 ? 'good' : 'bad') : ''}
    </section>
    <ul class="lm-insights">
      ${first ? `<li>Of your next repayment on <b>${fmtD(first.date)}</b>, <b>${money(first.interest)}</b> goes to interest and <b>${money(first.principal)}</b> reduces the balance (${(first.principal / first.cash * 100).toFixed(0)}% principal).</li>` : ''}
      ${!plus100.never && !scen.never ? `<li>Each extra <b>${money(100, true)} a fortnight</b> saves <b>${money(scen.interest - plus100.interest)}</b> interest and finishes <b>${fmtDur(scen.n - plus100.n)}</b> sooner.</li>` : ''}
      ${!up1.never && !scen.never ? `<li>A <b>1% rate rise</b> adds <b>${money(up1.interest - scen.interest)}</b> interest${up1.n > scen.n ? ` and <b>${fmtDur(up1.n - scen.n)}</b>` : ''}. Keeping your payoff date would need about <b>${money(keep1)}</b> a fortnight.</li>` : ''}
      ${half && !half.never && !scen.never ? `<li>Paying <b>half the monthly repayment every fortnight</b> (${money(half.pay)}) makes 13 monthly repayments a year: <b>${money(scen.interest - half.interest)}</b> less interest, <b>${fmtDur(scen.n - half.n)}</b> sooner.</li>` : ''}
      ${sc.offset ? `<li>The <b>${money(sc.offset)}</b> offset balance cuts the interest-bearing balance to ${money(Math.max(0, +l.balance - sc.offset))}.</li>` : ''}
      ${scen.never ? `<li class="txt-bad">At ${fmtPct(first?.rate)} the fortnightly repayment of ${money(scen.pay)} doesn't cover the interest (${money(first?.interest)}), so the balance grows. You need more than ${money(first?.interest)} a fortnight.</li>` : ''}
    </ul>
    <div class="lm-grid2">
      <div><div class="lm-card-h"><h4>Balance over time</h4><span class="lm-legend"><span><i style="background:var(--accent)"></i>Scenario</span><span><i class="dash"></i>Baseline</span><span><i style="background:var(--warn)"></i>Rate</span></span></div><div class="lm-chart" id="lmChartLoan"></div></div>
      <div><div class="lm-card-h"><h4>Principal vs interest by year</h4><span class="lm-legend"><span><i style="background:var(--good)"></i>Principal</span><span><i style="background:var(--loan)"></i>Interest</span></span></div><div class="lm-chart" id="lmChartYears"></div></div>
    </div>
    <div class="lm-grid2">
      <div><h4>Interest rate stress test</h4><div class="lm-table-wrap"><table class="lm-table">
        <thead><tr><th>Rate change</th><th>Payoff</th><th>Interest</th><th>vs today</th><th title="Fortnightly repayment needed to keep today's payoff date">To keep payoff</th></tr></thead>
        <tbody>${stress.map(({ s, r, need }) => `<tr class="${s === (+sc.shock || 0) ? 'sel' : ''}" data-lm-shock="${s}" tabindex="0" title="Apply this stress">
          <td>${s > 0 ? '+' : ''}${s.toFixed(2)}%</td><td>${r.never ? 'Never' : fmtD(r.payoff, { month: 'short', year: 'numeric' })}</td>
          <td class="num">${r.never ? '—' : money(r.interest, true)}</td>
          <td class="num ${r.interest > base.interest + 1 ? 'txt-bad' : r.interest < base.interest - 1 ? 'txt-good' : ''}">${r.never || base.never ? '—' : (r.interest >= base.interest ? '+' : '−') + money(Math.abs(r.interest - base.interest), true)}</td>
          <td class="num">${need ? money(need) : '—'}</td></tr>`).join('')}</tbody></table></div></div>
      <div><h4>Extra repayment projections</h4><div class="lm-table-wrap"><table class="lm-table">
        <thead><tr><th>Extra / fortnight</th><th>Payoff</th><th>Time saved</th><th>Interest saved</th></tr></thead>
        <tbody>${extras.map(({ e, r }) => `<tr class="${e === (+sc.extra || 0) ? 'sel' : ''}" data-lm-extra="${e}" tabindex="0" title="Apply this extra repayment">
          <td>${e ? money(e) : 'None'}</td><td>${r.never ? 'Never' : fmtD(r.payoff, { month: 'short', year: 'numeric' })}</td>
          <td>${r.never || base.never ? '—' : fmtDur(Math.max(0, base.n - r.n))}</td>
          <td class="num txt-good">${r.never || base.never ? '—' : money(Math.max(0, base.interest - r.interest))}</td></tr>`).join('')}</tbody></table></div></div>
    </div>
    <div class="lm-rates">
      <h4>Planned interest rate changes</h4>
      <p class="form-note">A change applies from the repayment on or after its date until the next change. You can also edit the rate on any repayment in the schedule below. Changes are saved with the loan.</p>
      <div class="lm-rate-list">${changes.length ? changes.map(c => `<span class="chip lm-rc">from <b>${fmtD(c.d)}</b>: <b>${fmtPct(c.rate)}</b><button type="button" data-lm-rmrate="${c.date}" aria-label="Remove change on ${fmtD(c.d)}">✕</button></span>`).join('') : `<span class="muted">None. Every repayment uses today's ${fmtPct(l.rate)}.</span>`}</div>
      <div class="lm-rate-add">
        <label class="field"><span>From date</span><input id="lmRcDate" type="date" value="${first ? isoDate(addDays(first.date, 26 * FN_DAYS / 2)) : ''}"></label>
        <label class="field"><span>New rate (APR %)</span><input id="lmRcRate" type="number" inputmode="decimal" min="0" max="60" step="0.05" value="${(+l.rate || 0).toFixed(2)}"></label>
        <button type="button" class="btn primary sm" data-lm-addrate>＋ Add change</button>
      </div>
    </div>
    <div class="lm-sched-h"><h4>Amortization schedule · fortnightly${shockNote}</h4>
      <div class="lm-sched-actions"><button type="button" class="btn ghost sm" data-lm-years="open">Expand all</button><button type="button" class="btn ghost sm" data-lm-years="close">Collapse all</button><button type="button" class="btn ghost sm" data-lm-csv>⤓ CSV</button></div></div>
    <div class="lm-sched" id="lmSched">${[...byYear].map(([y, rows]) => {
      const t = rows.reduce((o, r) => (o.int += r.interest, o.pr += r.principal, o.ex += r.extra, o.cash += r.cash, o), { int: 0, pr: 0, ex: 0, cash: 0 });
      return `<details data-y="${y}"${openYears.has(y) ? ' open' : ''}>
        <summary><span class="lm-y">${y}</span><span>${rows.length} repayments</span><span>Paid <b>${money(t.cash, true)}</b></span><span>Interest <b class="txt-bad">${money(t.int, true)}</b></span><span>Principal <b class="txt-good">${money(t.pr, true)}</b></span><span>Balance <b>${money(rows[rows.length - 1].closing, true)}</b></span></summary>
        <div class="lm-table-wrap"><table class="lm-table lm-amort"><thead><tr><th>#</th><th>Date</th><th>Rate %</th><th>Opening</th><th>Repayment</th><th>Extra</th><th>Interest</th><th>Principal</th><th>Closing</th><th>Total interest</th></tr></thead>
        <tbody>${rows.map(r => `<tr class="${r.changed ? 'rc' : ''}${r.principal < 0 ? ' neg' : ''}">
          <td>${r.n}</td><td>${fmtD(r.date, { day: 'numeric', month: 'short', year: '2-digit' })}</td>
          <td><input class="lm-rate" type="number" inputmode="decimal" min="0" max="60" step="0.05" value="${r.planned.toFixed(2)}" data-lm-rate="${isoDate(r.date)}" aria-label="Interest rate from repayment ${r.n}">${sc.shock ? `<small>${fmtPct(r.rate)}</small>` : ''}</td>
          <td class="num">${money(r.opening)}</td><td class="num">${money(r.payment)}</td><td class="num">${r.extra ? money(r.extra) : ''}</td>
          <td class="num txt-bad">${money(r.interest)}</td><td class="num txt-good">${money(r.principal)}</td><td class="num"><b>${money(r.closing)}</b></td><td class="num muted">${money(r.cum)}</td></tr>`).join('')}</tbody></table></div>
      </details>`;
    }).join('')}${scen.never ? `<p class="txt-bad">Schedule stops after 50 years: the balance never reaches zero at this repayment.</p>` : ''}</div>`;
  drawLoanLines($('#lmChartLoan'), base, scen);
  drawYearBars($('#lmChartYears'), scen.rows);
  ui.lmLast = { l, scen };
}
function lmCsv() {
  const { l, scen } = ui.lmLast || {}; if (!l) return;
  const sp = scen.rows.some(r => r.spend > 0);
  const head = ['Repayment', 'Date', 'Planned rate %', 'Effective rate %', 'Opening', ...(sp ? ['New purchases'] : []), 'Repayment', 'Extra', 'Interest', 'Principal', 'Closing', 'Total interest'];
  const lines = [head, ...scen.rows.map(r => [r.n, isoDate(r.date), r.planned.toFixed(3), r.rate.toFixed(3), r.opening.toFixed(2), ...(sp ? [r.spend.toFixed(2)] : []), r.payment.toFixed(2), r.extra.toFixed(2), r.interest.toFixed(2), r.principal.toFixed(2), r.closing.toFixed(2), r.cum.toFixed(2)])];
  const csv = lines.map(row => row.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `${l.name.replace(/[^\w-]+/g, '_')}_fortnightly_schedule.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function wireLoanManager() {
  const root = $('#tools');
  let t;
  const later = fn => { clearTimeout(t); t = setTimeout(fn, 160); };
  root.addEventListener('input', e => {
    if (ui.page !== 'loans') return;
    const U = lmUi(), k = e.target.dataset.lm;
    if (k) {
      U[k] = k === 'lumpDate' ? e.target.value : +e.target.value || 0;
      if (k === 'shock') $('#lmShockOut').textContent = `${U.shock > 0 ? '+' : ''}${U.shock.toFixed(2)}%`;
      later(() => renderLmDetail());
    } else if (e.target.id === 'lmBudget') { U.budget = +e.target.value || 0; later(renderLmStrategy); }
  });
  root.addEventListener('change', e => {
    if (ui.page !== 'loans') return;
    const iso = e.target.dataset.lmRate; if (!iso) return;
    const l = state.loans.find(x => x.id === lmUi().sel);
    if (l) setRateChange(l, iso, parseFloat(e.target.value));
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('tr[tabindex]')) e.target.click();
  });
  root.addEventListener('click', e => {
    if (ui.page !== 'loans') return;
    const U = lmUi(), l = () => state.loans.find(x => x.id === U.sel);
    const b = e.target.closest('[data-lm-sel],[data-lm-edit],[data-lm-basis],[data-lm-reset],[data-lm-shock],[data-lm-extra],[data-lm-rmrate],[data-lm-addrate],[data-lm-years],[data-lm-csv]');
    if (!b) return;
    const d = b.dataset;
    if (d.lmSel) {
      if (U.sel === d.lmSel) return;
      U.sel = d.lmSel;
      $$('[data-lm-sel]').forEach(x => x.classList.toggle(x.tagName === 'TR' ? 'sel' : 'active', x.dataset.lmSel === U.sel));
      $$('#lmSched details').forEach(x => x.removeAttribute('open'));
      renderLmDetail(true);
      if (b.tagName === 'TR') $('#lmDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (d.lmEdit) openEditorFor(d.lmEdit);
    else if (d.lmBasis) { U.basis = d.lmBasis; renderLmDetail(true); }
    else if ('lmReset' in d) { Object.assign(U, { extra: 0, lump: 0, lumpDate: '', offset: 0, shock: 0, basis: 'equiv' }); renderLmDetail(true); }
    else if (d.lmShock) { U.shock = +d.lmShock; renderLmDetail(true); }
    else if (d.lmExtra) { U.extra = +d.lmExtra; renderLmDetail(true); }
    else if (d.lmRmrate) { const x = l(); if (x) removeRateChange(x, d.lmRmrate); }
    else if ('lmAddrate' in d) {
      const x = l(), iso = $('#lmRcDate').value, r = parseFloat($('#lmRcRate').value);
      if (!iso) return toast('Pick the date the new rate starts', 'error');
      if (x) setRateChange(x, iso, r);
    } else if (d.lmYears) $$('#lmSched details').forEach(x => (d.lmYears === 'open' ? x.setAttribute('open', '') : x.removeAttribute('open')));
    else if ('lmCsv' in d) lmCsv();
  });
}

/* ------------------------------------------------------------------ */
/* Credit Card Manager: card payoff projections + statement analysis   */
/* ------------------------------------------------------------------ */
// Cards use the same fortnightly engine as the Loan Manager (amortize), with extras for
// cards: new spending each fortnight, the minimum-repayment rule and balance transfers.
const cmCards = () => state.cards;
const cmUi = () => (ui.cm ||= { sel: null, extra: 0, lump: 0, lumpDate: '', shock: 0, spend: 0, mode: 'mine', minPct: 2,
  bt: false, btMonths: 12, btRate: 0, btFee: 2, budget: 0, aCard: 'all', aPeriod: 'latest', q: '', qCat: '', show: 60, imp: null, fresh: null });
const CM_BASE = { extra: 0, lump: 0, lumpDate: '', shock: 0, spend: 0, bt: false, mode: 'mine' };
const cmPay = l => fortnightlyPayment(l) || 0;
const cmProjectable = l => +l.balance > 0 && l.rate != null && l.rate !== '';
const cmLimit = l => +l.creditLimit || 0;
const cmUtil = l => (cmLimit(l) ? (+l.balance || 0) / cmLimit(l) * 100 : null);
const utilCls = u => (u == null ? '' : u < 30 ? 'good' : u < 50 ? 'warn' : 'bad');
const fmtDurN = (r) => (r.never ? '50+ years' : fmtDur(r.n));
// scenario options for amortize(): the card's own repayment, or the minimum repayment rule
function cmOpts(l, U = cmUi(), over = {}) {
  const s = { ...U, ...over };
  const o = { extra: s.extra, lump: s.lump, lumpDate: s.lumpDate, shock: s.shock, spend: s.spend };
  if (s.mode === 'min' || !cmPay(l)) { o.minPct = s.minPct; o.payment = 0; }
  if (s.bt) Object.assign(o, { promoMonths: s.btMonths, promoRate: s.btRate, fee: (+l.balance || 0) * (+s.btFee || 0) / 100 });
  return o;
}
// stand-in for strategySim(): cards without a set repayment pay today's minimum
const cmAsLoan = l => ({ ...l, _fn: cmPay(l) || cmMinFn(+l.balance || 0, cmUi().minPct) });

/* ---- statement categories ---- */
const CM_CATS = [
  ['fees', 'Fees & interest', '⚠️', '#f87171', /interest|\bfees?\b|late payment|annual fee|cash advance|over ?limit|international transaction|foreign transaction/],
  ['subs', 'Subscriptions', '📺', '#c084fc', /netflix|spotify|\bstan\b|binge|disney|apple\.com|itunes|google \*|youtube|prime video|amazon prime|audible|kayo|foxtel|paramount|microsoft|adobe|dropbox|icloud|openai|patreon|subscription|streamflix|tunebox|cloudvault/],
  ['dining', 'Dining & takeaway', '🍽️', '#fb923c', /restaurant|\bcafe|caf[eé]\b|coffee|mcdonald|kfc|hungry jack|domino|pizza|sushi|uber\W*eats|doordash|menulog|deliveroo|grill|kitchen|\bbar\b|\bpub\b|bistro|burger|thai|noodle|espresso|starbucks|subway|nando|bakehouse|dumpling|taco/],
  ['groceries', 'Groceries', '🛒', '#a3e635', /woolworths|\bcoles\b|\baldi\b|\biga\b|foodworks|harris farm|supermarket|grocer|fresh ?mart|costco|butcher|bakery|fruit|green ?grocer|deli\b/],
  ['transport', 'Fuel & transport', '⛽', '#facc15', /fuel|petrol|\bbp\b|\bshell\b|ampol|caltex|7-?eleven|united petrol|\buber\b(?!\W*eats)|didi|taxi|13cabs|\bopal\b|myki|go card|transport|parking|\btoll|linkt|e-?toll|servo|car wash/],
  ['travel', 'Travel', '✈️', '#22d3ee', /qantas|virgin aus|jetstar|airline|airways|\bair\b|airbnb|booking\.com|expedia|hotel|motel|resort|hostel|travel|flight|airport/],
  ['health', 'Health & fitness', '🩺', '#2dd4bf', /chemist|pharmacy|priceline|medical|doctor|dental|dentist|physio|hospital|clinic|optometr|specsavers|\bgym\b|fitness|pathology|bupa|medibank|\bhcf\b|\bnib\b|vet\b|veterinary/],
  ['bills', 'Bills & utilities', '💡', '#60a5fa', /energy|electric|\bagl\b|origin|water|\bgas\b|telstra|optus|vodafone|\btpg\b|broadband|internet|mobile|insurance|council|\brates\b/],
  ['fun', 'Entertainment', '🎟️', '#a78bfa', /cinema|hoyts|event cinemas|ticketek|ticketmaster|steam|playstation|xbox|nintendo|bowling|museum|\bzoo\b|concert|theatre|games/],
  ['shopping', 'Shopping', '🛍️', '#f472b6', /amazon|ebay|kmart|target|big w|myer|david jones|jb hi|harvey norman|officeworks|bunnings|ikea|uniqlo|cotton on|rebel|catch\.com|temu|shein|iconic|store|\bshop|outlet|hardware|homeware|books?\b|clothing/],
  ['cash', 'Cash & transfers', '🏧', '#94a3b8', /\batm\b|cash withdrawal|transfer|bpay|osko|payid/],
  ['payment', 'Payments & refunds', '↩️', '#34d399', null],
  ['other', 'Other', '🏷️', '#64748b', null],
].map(([id, name, icon, color, re]) => ({ id, name, icon, color, re }));
const CM_CAT = Object.fromEntries(CM_CATS.map(c => [c.id, c]));
// "SQ *BEAN THERE CAFE 0412 SYDNEY NS AUS" → "Bean There Cafe"
function cmMerchant(desc) {
  let s = String(desc || '').toUpperCase()
    .replace(/^(VISA|MASTERCARD|EFTPOS|DEBIT|CREDIT)( CARD)?( PURCHASE)?\s*-?\s*/, '')
    .replace(/^(SQ|SP|PP|PAYPAL|ZLR|LS|IZ|SMP)\s*\*\s*/, '')
    .replace(/\bCARD\s*X*\d{2,}\b.*$/, '').replace(/^(\S+?)\.(COM|NET|ORG|IO)(\.AU)?\b/, '$1').replace(/\s\S+\.(COM|NET|ORG|IO)(\.AU)?\b/g, ' ').replace(/\bVALUE DATE.*$/, '')
    .replace(/\*/g, ' ').replace(/\d{3,}/g, ' ').replace(/[#:]/g, ' ')
    .replace(/\b(PTY|LTD|LIMITED|INC|AUS|AU|AUSTRALIA|NSW|VIC|QLD|WA|SA|TAS|ACT|NT|NS)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const w = s.split(' ').filter(x => x.length > 1 || /\w/.test(x)).slice(0, 3).join(' ');
  return (w || String(desc || '?').slice(0, 24)).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
const cmKey = desc => cmMerchant(desc).toLowerCase();
function cmAutoCat(t) {
  if (t.amt < 0) return 'payment';
  const s = `${t.desc} ${t.bc || ''}`.toLowerCase();
  for (const c of CM_CATS) if (c.re && c.re.test(s)) return c.id;
  return 'other';
}
const cmCatOf = t => (t.amt < 0 ? 'payment' : state.settings.merchantCats?.[cmKey(t.desc)] || cmAutoCat(t));

// every statement transaction once, even if two uploaded statements overlap
function cmTxns() {
  const seen = new Map(), out = [];
  const stmts = [...(state.statements || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const s of stmts) {
    const local = new Map();
    for (const t of s.txns || []) {
      const k = `${s.cardId}|${t.d}|${(+t.amt).toFixed(2)}|${t.desc}`;
      const c = (local.get(k) || 0) + 1; local.set(k, c);
      if (c <= (seen.get(k) || 0)) continue;
      seen.set(k, c);
      const date = parseYMD(t.d); if (!date) continue;
      out.push({ ...t, amt: +t.amt, date, card: s.cardId || '', stmt: s.id, merchant: cmMerchant(t.desc), key: cmKey(t.desc) });
    }
  }
  for (const t of out) t.cat = cmCatOf(t);
  return out.sort((a, b) => b.date - a.date);
}
const sumAmt = a => a.reduce((s, t) => s + t.amt, 0);
// average new purchases per fortnight on a card, from its statements
function cmSpendRate(cardId, all = cmTxns()) {
  const tx = all.filter(t => t.card === cardId && t.amt > 0 && t.cat !== 'fees');
  if (tx.length < 3) return null;
  const span = dayDiff(tx[tx.length - 1].date, tx[0].date) + 1;
  if (span < 14) return null;
  return { perFn: sumAmt(tx) / span * FN_DAYS, days: span };
}

/* ---- CSV statement parsing ---- */
function cmParseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const sample = text.split(/\r?\n/).slice(0, 12);
  const delim = [',', ';', '\t', '|'].map(d => [d, sample.reduce((s, l) => s + l.split(d).length - 1, 0)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c));
}
const CM_MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function cmDate(s, fmt = 'dmy') {
  s = String(s || '').trim();
  const yr = y => (y.length === 2 ? 2000 + +y : +y);
  const mk = (y, mo, d) => { const x = new Date(y, mo, d); return mo >= 0 && mo < 12 && x.getMonth() === mo && x.getDate() === d && y > 1990 && y < 2100 ? x : null; };
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return mk(+m[1], m[2] - 1, +m[3]);
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*\.?[-/. ,]+(\d{2,4})\b/.exec(s);
  if (m && m[2].toLowerCase() in CM_MON) return mk(yr(m[3]), CM_MON[m[2].toLowerCase()], +m[1]);
  m = /^([A-Za-z]{3})[A-Za-z]*\.?[ -](\d{1,2}),?[ -](\d{2,4})\b/.exec(s);
  if (m && m[1].toLowerCase() in CM_MON) return mk(yr(m[3]), CM_MON[m[1].toLowerCase()], +m[2]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(s);
  if (m) return fmt === 'mdy' ? mk(yr(m[3]), m[1] - 1, +m[2]) : mk(yr(m[3]), m[2] - 1, +m[1]);
  return null;
}
function cmNum(s) {
  s = String(s ?? '').trim(); if (!s || !/\d/.test(s)) return null;
  let neg = false, cr = null;
  if (/\bCR\.?$|\dCR$/i.test(s)) { cr = true; s = s.replace(/CR\.?$/i, ''); }
  else if (/\bDR\.?$|\dDR$/i.test(s)) { cr = false; s = s.replace(/DR\.?$/i, ''); }
  s = s.trim();
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/^-|-$/.test(s.replace(/[^\d.,-]/g, ''))) neg = !neg;
  s = s.replace(/[^\d.,]/g, '');
  s = /,\d{1,2}$/.test(s) && !s.includes('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const v = parseFloat(s);
  return Number.isFinite(v) ? { v: neg ? -v : v, cr } : null;
}
// work out which column is which, the date order and which sign means a purchase
function cmGuess(rows) {
  const anyDate = c => cmDate(c, 'dmy') || cmDate(c, 'mdy');
  const hi = rows.slice(0, 15).findIndex(r => r.some(c => /date/i.test(c)) && !r.some(anyDate));
  const header = hi >= 0 ? rows[hi] : null;
  const data = rows.slice(hi + 1);
  const ncol = Math.max(1, ...data.slice(0, 50).map(r => r.length), header?.length || 0);
  const col = re => (header ? header.findIndex(h => re.test(h)) : -1);
  let date = col(/^(transaction |trans\.? |purchase )?date/i); if (date < 0) date = col(/date/i);
  let desc = col(/desc|details|narrative|merchant|payee|particulars|memo|^transaction$|^name/i);
  let debit = col(/debit|withdraw|money out|paid out/i), credit = col(/credit|deposit|money in|paid in/i);
  let amt = col(/amount|^value|^aud/i);
  const cat = col(/categor/i);
  const stats = [...Array(ncol).keys()].map(i => {
    const v = data.slice(0, 80).map(r => r[i] ?? '').filter(Boolean), n = v.length || 1;
    return { i, dates: v.filter(anyDate).length / n, nums: v.filter(x => cmNum(x) && !/[a-z]{3,}/i.test(x.replace(/\b[CD]R\b/i, ''))).length / n,
      len: v.reduce((s, x) => s + x.length, 0) / n };
  });
  if (date < 0) date = stats.find(s => s.dates > 0.8)?.i ?? 0;
  const numeric = stats.filter(s => s.i !== date && s.nums > 0.8).map(s => s.i);
  if (amt >= 0) { debit = -1; credit = -1; }
  else if (debit < 0 || credit < 0) { debit = credit = -1; amt = numeric[0] ?? -1; }
  if (desc < 0) desc = stats.filter(s => s.i !== date && !numeric.includes(s.i) && s.i !== cat).sort((a, b) => b.len - a.len)[0]?.i ?? -1;
  const dv = data.map(r => r[date] || '').filter(Boolean);
  const fmt = dv.some(v => { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]/.exec(v); return m && +m[2] > 12; }) ? 'mdy' : 'dmy';
  let sign = 'pos';
  if (amt >= 0) {
    const vals = data.map(r => cmNum(r[amt])).filter(x => x && x.cr == null);
    if (vals.filter(x => x.v < 0).length > vals.filter(x => x.v > 0).length) sign = 'neg';
  }
  return { hasHeader: hi >= 0, headerRow: hi, header, cols: { date, desc, amt, debit, credit, cat }, fmt, sign };
}
function cmBuild(imp) {
  const { cols, fmt, sign } = imp, txns = []; let skipped = 0;
  for (const r of imp.rows.slice(imp.headerRow + 1)) {
    const date = cmDate(r[cols.date], fmt);
    let amt = null;
    if (cols.amt >= 0) {
      const p = cmNum(r[cols.amt]);
      if (p) amt = p.cr === true ? -Math.abs(p.v) : p.cr === false ? Math.abs(p.v) : sign === 'pos' ? p.v : -p.v;
    } else if (cols.debit >= 0 || cols.credit >= 0) {
      const d = cmNum(r[cols.debit]), c = cmNum(r[cols.credit]);
      if (d || c) amt = (d ? Math.abs(d.v) : 0) - (c ? Math.abs(c.v) : 0);
    }
    if (!date || amt == null || Math.abs(amt) < 0.005) { skipped++; continue; }
    const t = { d: isoDate(date), desc: String(r[cols.desc] || '(no description)').replace(/\s+/g, ' ').slice(0, 140), amt: Math.round(amt * 100) / 100 };
    if (cols.cat >= 0 && r[cols.cat]) t.bc = String(r[cols.cat]).slice(0, 60);
    txns.push(t);
  }
  txns.sort((a, b) => a.d.localeCompare(b.d));
  return { txns, skipped };
}
async function cmLoadFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return toast('That file is over 5 MB. Export a shorter period.', 'error');
  if (!/\.(csv|txt|tsv)$/i.test(file.name) && !/csv|text/.test(file.type)) return toast('Choose a CSV statement export', 'error');
  const rows = cmParseCsv(await file.text());
  if (rows.length < 2) return toast('No rows found in that file', 'error');
  const U = impUi(), g = cmGuess(rows);
  if (ui.page === 'bills') {
    const funds = state.bills.map(b => b.autopayFrom).filter(Boolean);
    const common = [...new Set(funds)].sort((p, q) => funds.filter(x => x === q).length - funds.filter(x => x === p).length)[0];
    U.imp = { file: file.name, rows, ...g, cardId: (U.aAcct !== 'all' && U.aAcct !== 'none' ? U.aAcct : '') || common || state.inflows[0]?.id || '' };
  } else {
    const cards = cmCards();
    U.imp = { file: file.name, rows, ...g, cardId: (U.aCard !== 'all' && U.aCard !== 'none' ? U.aCard : '') || (cards.length === 1 ? cards[0].id : U.sel || '') };
  }
  renderCmImport();
  $('#cmImport')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function cmCommitImport() {
  const U = cmUi(), imp = U.imp; if (!imp) return;
  const { txns, skipped } = cmBuild(imp);
  if (!txns.length) return toast('No transactions could be read. Check the column mapping.', 'error');
  const before = cmTxns().length;
  const doc = { id: uid(), cardId: imp.cardId || '', file: imp.file, uploadedAt: new Date().toISOString(), createdAt: Date.now(), from: txns[0].d, to: txns[txns.length - 1].d, txns };
  state.statements.push(doc);
  persist(() => Store.put('statements', doc));
  const added = cmTxns().length - before;
  U.imp = null; U.aCard = doc.cardId || 'none'; U.aPeriod = 'stmt:' + doc.id; U.q = ''; U.qCat = ''; U.show = 60;
  U.fresh = { id: doc.id, added, dup: txns.length - added, skipped };
  renderCardManager();
  $('#cmAnalysis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast(`Imported ${txns.length} transactions from ${imp.file}`);
  logActivity('📥', `Imported card statement "${imp.file}" (${txns.length} transactions)`, '#/cards');
}
function cmDeleteStatement(id) {
  const s = state.statements.find(x => x.id === id); if (!s) return;
  if (!confirm(`Delete the statement "${s.file}" (${s.txns.length} transactions)? This can't be undone.`)) return;
  state.statements = state.statements.filter(x => x.id !== id);
  persist(() => Store.remove('statements', id));
  const U = cmUi();
  if (U.aPeriod === 'stmt:' + id) U.aPeriod = 'latest';
  if (U.fresh?.id === id) U.fresh = null;
  logActivity('🗑️', `Deleted card statement "${s.file}"`, '#/cards');
  renderCardManager();
  toast('Statement deleted');
}

/* ---- analysis maths ---- */
function cmPeriods(txns, card) {
  const stmts = (state.statements || []).filter(s => card === 'all' || (s.cardId || 'none') === card)
    .sort((a, b) => (b.to || '').localeCompare(a.to || '') || (b.createdAt || 0) - (a.createdAt || 0));
  const months = [...new Set(txns.map(t => t.d.slice(0, 7)))].sort().reverse();
  return { stmts, months };
}
function cmRange(U, txns, P) {
  const p = U.aPeriod;
  if (p.startsWith('stmt:')) { const s = P.stmts.find(x => 'stmt:' + x.id === p); if (s) return { from: parseYMD(s.from), to: parseYMD(s.to), label: s.file }; }
  if (p.startsWith('m:')) { const [y, m] = p.slice(2).split('-').map(Number); return { from: new Date(y, m - 1, 1), to: new Date(y, m, 0), label: fmtD(new Date(y, m - 1, 1), { month: 'long', year: 'numeric' }) }; }
  if (p === 'latest' && P.stmts[0]) {
    if (U.aCard !== 'all') return { from: parseYMD(P.stmts[0].from), to: parseYMD(P.stmts[0].to), label: P.stmts[0].file };
    const per = new Map(); for (const s of P.stmts) if (!per.has(s.cardId || 'none')) per.set(s.cardId || 'none', s);
    const L = [...per.values()];
    return { from: new Date(Math.min(...L.map(s => +parseYMD(s.from)))), to: new Date(Math.max(...L.map(s => +parseYMD(s.to)))), label: L.length > 1 ? 'Latest statement of each card' : L[0].file };
  }
  if (!txns.length) return null;
  return { from: txns[txns.length - 1].date, to: txns[0].date, label: 'All statements' };
}
function cmSummary(tx) {
  const debits = tx.filter(t => t.amt > 0), credits = tx.filter(t => t.amt < 0);
  const byCat = new Map(), byMer = new Map();
  for (const t of debits) {
    const c = byCat.get(t.cat) || { id: t.cat, total: 0, n: 0 }; c.total += t.amt; c.n++; byCat.set(t.cat, c);
    const m = byMer.get(t.key) || { key: t.key, name: t.merchant, cat: t.cat, total: 0, n: 0 }; m.total += t.amt; m.n++; byMer.set(t.key, m);
  }
  return { debits, credits, spent: sumAmt(debits), paid: -sumAmt(credits), fees: sumAmt(debits.filter(t => t.cat === 'fees')),
    cats: [...byCat.values()].sort((a, b) => b.total - a.total), merchants: [...byMer.values()].sort((a, b) => b.total - a.total) };
}
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// merchants charging a similar amount at a steady rhythm (subscriptions, memberships, bills)
function cmRecurring(txns) {
  const by = new Map();
  for (const t of txns) if (t.amt > 0 && t.cat !== 'fees') { if (!by.has(t.key)) by.set(t.key, []); by.get(t.key).push(t); }
  const out = [];
  for (const [key, list] of by) {
    if (list.length < 2) continue;
    const ts = [...list].sort((a, b) => a.date - b.date);
    const amts = ts.map(t => t.amt), med = median(amts);
    if (amts.some(a => Math.abs(a - med) > Math.max(1, med * 0.15))) continue;
    const gaps = ts.slice(1).map((t, i) => dayDiff(ts[i].date, t.date)), g = median(gaps);
    const cadence = g >= 6 && g <= 8 ? ['Weekly', 52] : g >= 13 && g <= 16 ? ['Fortnightly', 26] : g >= 26 && g <= 35 ? ['Monthly', 12] : g >= 85 && g <= 95 ? ['Quarterly', 4] : g >= 350 && g <= 380 ? ['Yearly', 1] : null;
    if (!cadence || gaps.some(x => Math.abs(x - g) > Math.max(4, g * 0.25))) continue;
    out.push({ key, name: ts[0].merchant, cat: ts[ts.length - 1].cat, amt: med, cadence: cadence[0], yearly: med * cadence[1], last: ts[ts.length - 1].date, n: ts.length });
  }
  return out.sort((a, b) => b.yearly - a.yearly);
}
function cmUnusual(debits) {
  const byCat = new Map();
  for (const t of debits) { if (!byCat.has(t.cat)) byCat.set(t.cat, []); byCat.get(t.cat).push(t.amt); }
  const allMed = median(debits.map(t => t.amt));
  return debits.filter(t => {
    const m = median(byCat.get(t.cat)) || allMed;
    return t.cat !== 'fees' && t.amt >= 100 && t.amt > 3 * Math.max(m, allMed) && (byCat.get(t.cat).length >= 3 || t.amt > 5 * allMed);
  }).sort((a, b) => b.amt - a.amt).slice(0, 5);
}
function cmDupes(debits) {
  const out = [], s = [...debits].sort((a, b) => a.date - b.date);
  for (let i = 1; i < s.length; i++) {
    for (let j = i - 1; j >= 0 && dayDiff(s[j].date, s[i].date) <= 1; j--) {
      if (s[j].key === s[i].key && s[j].card === s[i].card && Math.abs(s[j].amt - s[i].amt) < 0.005 && s[i].cat !== 'subs') { out.push(s[i]); break; }
    }
  }
  return out.slice(0, 6);
}

/* ---- analysis charts ---- */
function drawDonut(el, items, total) {
  el.innerHTML = '';
  const S = 220, R = S / 2, svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${S} ${S}`).attr('width', S).attr('height', S);
  const g = svg.append('g').attr('transform', `translate(${R},${R})`);
  const arcs = d3.pie().sort(null).value(d => d.total)(items);
  const arc = d3.arc().innerRadius(R * 0.62).outerRadius(R - 4).padAngle(0.012).cornerRadius(3);
  const label = svg.append('text').attr('class', 'cm-donut-v').attr('x', R).attr('y', R - 2).attr('text-anchor', 'middle').text(money(total, true));
  const sub = svg.append('text').attr('class', 'cm-donut-s').attr('x', R).attr('y', R + 16).attr('text-anchor', 'middle').text('spent');
  g.selectAll('path').data(arcs).join('path').attr('d', arc).attr('fill', d => CM_CAT[d.data.id].color).attr('class', 'cm-slice')
    .on('pointerenter', (ev, d) => { label.text(money(d.data.total, true)); sub.text(`${CM_CAT[d.data.id].name} · ${(d.data.total / total * 100).toFixed(0)}%`); })
    .on('pointerleave', () => { label.text(money(total, true)); sub.text('spent'); });
}
function drawSpendBars(el, tx, from, to) {
  const days = dayDiff(from, to) + 1;
  const unit = days <= 45 ? 'day' : days <= 240 ? 'week' : 'month';
  const bucketOf = d => unit === 'day' ? d : unit === 'week' ? addDays(d, -((d.getDay() + 6) % 7)) : new Date(d.getFullYear(), d.getMonth(), 1);
  const map = new Map();
  for (let d = bucketOf(from); d <= to; d = unit === 'day' ? addDays(d, 1) : unit === 'week' ? addDays(d, 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1)) map.set(+d, { date: d });
  const top = [...new Set(cmSummary(tx).cats.slice(0, 5).map(c => c.id))];
  const keys = [...top, 'rest'];
  for (const b of map.values()) for (const k of keys) b[k] = 0;
  for (const t of tx) if (t.amt > 0) { const b = map.get(+bucketOf(t.date)); if (b) b[top.includes(t.cat) ? t.cat : 'rest'] += t.amt; }
  const data = [...map.values()];
  const f = chartFrame(el, 230);
  const x = d3.scaleBand().domain(data.map(d => +d.date)).range([f.m.l, f.W - f.m.r]).padding(0.15);
  const st = d3.stack().keys(keys)(data);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => keys.reduce((s, k) => s + d[k], 0)) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  const tf = unit === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' };
  const every = Math.ceil(data.length / Math.max(2, Math.floor(f.iw / 60)));
  chartAxes(f, x, y, null, (v, i) => (i % every ? '' : fmtD(new Date(v), tf)));
  const color = k => (k === 'rest' ? '#475569' : CM_CAT[k].color);
  f.svg.append('g').selectAll('g').data(st).join('g').attr('fill', d => color(d.key))
    .selectAll('rect').data(d => d).join('rect').attr('x', d => x(+d.data.date)).attr('width', x.bandwidth())
    .attr('y', d => y(d[1])).attr('height', d => Math.max(0, y(d[0]) - y(d[1])));
  chartHover(el, f, d => x(+d.date) + x.bandwidth() / 2, data, d => `<div class="lm-tip-h">${unit === 'week' ? 'Week of ' : ''}${fmtD(d.date, unit === 'month' ? { month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })}</div>`
    + keys.filter(k => d[k] > 0).map(k => tipRow(color(k), k === 'rest' ? 'Everything else' : CM_CAT[k].name, money(d[k]))).join('')
    + `<div class="lm-tip-row total"><span>Spent</span><b>${money(keys.reduce((s, k) => s + d[k], 0))}</b></div>`,
    mx => Math.max(0, Math.min(data.length - 1, Math.floor((mx - f.m.l) / (f.iw / data.length)))));
  return { unit, keys, color };
}
function drawWeekdays(el, tx, from, to) {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], tot = Array(7).fill(0), cnt = Array(7).fill(0);
  for (let d = from; d <= to; d = addDays(d, 1)) cnt[(d.getDay() + 6) % 7]++;
  for (const t of tx) if (t.amt > 0 && t.cat !== 'fees') tot[(t.date.getDay() + 6) % 7] += t.amt;
  const data = names.map((n, i) => ({ n, v: cnt[i] ? tot[i] / cnt[i] : 0, total: tot[i] }));
  const f = chartFrame(el, 200);
  const x = d3.scaleBand().domain(names).range([f.m.l, f.W - f.m.r]).padding(0.25);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.v) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  chartAxes(f, x, y);
  const mx = d3.max(data, d => d.v);
  f.svg.append('g').selectAll('rect').data(data).join('rect').attr('class', d => 'cm-wd' + (d.v === mx && mx > 0 ? ' top' : ''))
    .attr('x', d => x(d.n)).attr('width', x.bandwidth()).attr('y', d => y(d.v)).attr('height', d => y(0) - y(d.v)).attr('rx', 4);
  chartHover(el, f, d => x(d.n) + x.bandwidth() / 2, data, d => `<div class="lm-tip-h">${d.n}</div>` + tipRow('var(--accent)', 'Average per day', money(d.v)) + tipRow('var(--muted)', 'Total', money(d.total)),
    m => Math.max(0, Math.min(6, Math.floor((m - f.m.l) / (f.iw / 7)))));
}

/* ---- page ---- */
function renderCardManager() {
  const el = $('#tools'); if (!el || !state) return;
  state.statements ||= [];
  const cards = cmCards(), U = cmUi();
  const ok = cards.filter(cmProjectable), bad = cards.filter(l => !cmProjectable(l));
  if (!ok.find(l => l.id === U.sel)) U.sel = ok[0]?.id || null;
  const projs = ok.map(l => ({ l, r: amortize(l, cmOpts(l, U, CM_BASE)) }));
  const owed = cards.reduce((s, l) => s + (+l.balance || 0), 0);
  const limit = cards.reduce((s, l) => s + cmLimit(l), 0);
  const limBal = cards.filter(cmLimit).reduce((s, l) => s + (+l.balance || 0), 0);
  const util = limit ? limBal / limit * 100 : null;
  const fortnightly = projs.reduce((s, p) => s + p.r.pay, 0);
  const wRate = ok.reduce((s, l) => s + (+l.balance) * plannedRateAt(l, rateChangesOf(l), todayDate()), 0) / (ok.reduce((s, l) => s + (+l.balance), 0) || 1);
  const totInt = projs.reduce((s, p) => s + p.r.interest, 0);
  const anyNever = projs.some(p => p.r.never);
  const debtFree = projs.length && !anyNever ? new Date(Math.max(...projs.map(p => +p.r.payoff))) : null;
  const thisFn = projs.reduce((s, p) => s + (p.r.rows[0]?.interest || 0), 0);
  const all = cmTxns(), nStmt = state.statements.length;

  el.innerHTML = `<div class="lm cm">
    <header class="lm-head">
      <div><h2>💳 Credit Card Manager</h2>
      <p>Card balances are projected <b>fortnightly</b> with interest charged daily (APR ÷ 365 × 14 days), using each card's balance, rate, repayment and limit from Master Data → Credit cards. Upload a CSV statement from your bank to analyse where the money goes; statements are encrypted like everything else.</p></div>
      <div class="cm-head-actions"><button type="button" class="btn primary sm" data-cm-upload>⤒ Upload CSV statement</button><a class="btn ghost sm" href="#/master/cards">✎ Add or edit cards</a></div>
    </header>
    <input type="file" id="cmFile" accept=".csv,.tsv,.txt,text/csv" hidden>
    ${cards.length ? `<section class="lm-kpis">
      ${kpi('Card balances', money(owed), `${cards.length} card${cards.length === 1 ? '' : 's'}`)}
      ${kpi('Credit limit', limit ? money(limit) : '—', limit ? `${money(Math.max(0, limit - limBal))} available` : 'add limits in Master Data')}
      ${kpi('Utilisation', util == null ? '—' : fmtPct(util, 0), util == null ? '' : util < 30 ? 'healthy: under 30%' : util < 50 ? 'aim for under 30%' : 'high: hurts your credit score', utilCls(util))}
      ${kpi('Repayments / fortnight', money(fortnightly), `${money(fortnightly * 26 / 12, true)} a month equivalent`)}
      ${kpi('Weighted APR', fmtPct(wRate), `${money(thisFn)} interest this fortnight`, 'warn')}
      ${kpi('Interest still to pay', anyNever ? '—' : money(totInt), anyNever ? 'a card never clears at its repayment' : `at current repayments`, 'bad')}
      ${kpi('Cards cleared by', debtFree ? fmtD(debtFree, { month: 'short', year: 'numeric' }) : projs.length ? 'Never' : '—', debtFree ? `in ${fmtDur(Math.max(...projs.map(p => p.r.n)))}` : projs.length ? 'a repayment doesn\'t cover its interest' : '', debtFree ? 'good' : 'bad')}
    </section>` : `<div class="tool-empty cm-empty"><div class="tool-ico">💳</div><h2>No credit cards yet</h2>
      <p>Add your cards in Master Data → <b>Credit cards</b>, with limit, balance, APR and repayment, to see payoff projections. You can still upload statements below.</p>
      <a class="btn primary" href="#/master/cards">＋ Add a card</a></div>`}
    ${ok.length ? `<div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Card balance projection</h3><span class="lm-legend" id="cmStackLegend"></span></div>
        <div class="lm-chart" id="cmChartAll"></div></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>Payoff strategies</h3></div>
        <label class="lm-inline">Extra each fortnight across all cards
          <input id="cmBudget" type="number" inputmode="decimal" min="0" step="10" value="${U.budget || ''}" placeholder="0"></label>
        <div id="cmStrat"></div></section>
    </div>` : ''}
    ${cards.length ? `<section class="card lm-card"><div class="lm-card-h"><h3>Cards at a glance</h3><small class="muted">Click a card for its projections and schedule</small></div>
      <div class="lm-table-wrap"><table class="lm-table lm-glance">
        <thead><tr><th>Card</th><th>Balance</th><th>Limit</th><th>Utilisation</th><th>APR</th><th>Per fortnight</th><th>Cleared</th><th>Interest to go</th><th>Minimum only</th></tr></thead>
        <tbody>${projs.map(({ l, r }) => {
          const u = cmUtil(l), mo = amortize(l, cmOpts(l, U, { ...CM_BASE, mode: 'min' }));
          return `<tr class="${l.id === U.sel ? 'sel' : ''}" data-cm-sel="${l.id}" tabindex="0">
          <td><span class="lm-name">💳 ${esc(l.name)}</span><small>${esc([l.issuer, l.network].filter(Boolean).join(' · ') || 'Credit card')}${l.accountNumber ? ' · ' + esc(maskAcct(l.accountNumber)) : ''}</small></td>
          <td class="num">${money(l.balance)}</td><td class="num">${cmLimit(l) ? money(cmLimit(l), true) : '—'}</td>
          <td>${u == null ? '<small class="muted">no limit set</small>' : `<div class="cm-util ${utilCls(u)}"><i style="width:${Math.min(100, u).toFixed(1)}%"></i></div><small>${u.toFixed(0)}% · ${money(Math.max(0, cmLimit(l) - l.balance), true)} free</small>`}</td>
          <td class="num">${fmtPct(plannedRateAt(l, rateChangesOf(l), todayDate()))}${(l.rateChanges || []).length ? ' <span class="lm-flag" title="Has planned rate changes">⇅</span>' : ''}</td>
          <td class="num">${money(r.pay)}${cmPay(l) ? '' : ' <small class="muted">min</small>'}</td>
          <td>${r.never ? '<b class="txt-bad">Never</b>' : `${fmtD(r.payoff, { month: 'short', year: 'numeric' })}<small>${fmtDur(r.n)}</small>`}</td>
          <td class="num">${r.never ? '—' : money(r.interest)}</td>
          <td><span class="${mo.never ? 'txt-bad' : ''}">${fmtDurN(mo)}</span><small>${mo.never ? 'never clears' : money(mo.interest, true) + ' interest'}</small></td>
        </tr>`; }).join('')}
        ${bad.map(l => `<tr class="lm-bad"><td><span class="lm-name">💳 ${esc(l.name)}</span></td>
          <td colspan="7">${+l.balance > 0 ? 'Can\'t project yet: missing the interest rate.' : 'No balance owing: nothing to pay off.'}</td>
          <td><button type="button" class="btn ghost sm" data-lm-edit="${l.id}">✎ Edit in Master Data</button></td></tr>`).join('')}
        </tbody></table></div>
    </section>` : ''}
    ${ok.length ? `<section class="card lm-card lm-detail" id="cmDetail">
      <div class="lm-pick">${ok.map(l => `<button type="button" class="chip${l.id === U.sel ? ' active' : ''}" data-cm-sel="${l.id}" style="--c:var(--loan)">💳 ${esc(l.name)}</button>`).join('')}</div>
      <div class="lm-controls" id="cmControls"></div>
      <div id="cmResults"></div>
    </section>` : ''}
    <section class="card lm-card cm-analysis" id="cmAnalysis">
      <div class="lm-card-h"><h3>🧾 Spending analysis</h3><small class="muted">${nStmt ? `${nStmt} statement${nStmt === 1 ? '' : 's'} · ${all.length} transactions` : 'from uploaded CSV statements'}</small></div>
      <div class="cm-drop" id="cmDrop" data-cm-upload tabindex="0" role="button">
        <span class="cm-drop-ico">⤒</span>
        <div><b>Drop a CSV statement here</b> or click to choose a file<small>Most bank exports work: date, description and amount (or debit/credit) columns. You can check the column mapping before importing.</small></div>
      </div>
      <div id="cmImport"></div>
      <div id="cmAnalysisBody"></div>
    </section>
  </div>`;
  if (ok.length) {
    const colors = drawDebtStack($('#cmChartAll'), projs);
    $('#cmStackLegend').innerHTML = projs.map((p, i) => `<span><i style="background:${colors[i]}"></i>${esc(p.l.name)}</span>`).join('');
    renderCmStrategy();
    renderCmDetail(true);
  }
  renderCmImport();
  renderCmAnalysis(all);
}
function renderCmStrategy() {
  const box = $('#cmStrat'); if (!box) return;
  const ok = cmCards().filter(cmProjectable).map(cmAsLoan), b = +cmUi().budget || 0;
  if (ok.length < 2 && !b) {
    box.innerHTML = `<p class="muted cm-note">With one card, add an extra amount above to see how much sooner it clears. With several cards, this compares paying the highest-rate card first (avalanche) with the smallest balance first (snowball).</p>`;
    if (!ok.length) return;
  }
  const res = ['minimum', 'avalanche', 'snowball'].map(m => ({ m, r: strategySim(ok, b, m) }));
  const base = res[0].r;
  const label = { minimum: 'Current repayments', avalanche: 'Avalanche (highest APR first)', snowball: 'Snowball (smallest balance first)' };
  const best = res.filter(x => !x.r.never).sort((p, q) => p.r.interest - q.r.interest)[0];
  box.innerHTML += `<div class="lm-strats">${res.filter(x => ok.length > 1 || x.m !== 'snowball').map(({ m, r }) => `<div class="lm-strat${best && best.m === m && m !== 'minimum' ? ' best' : ''}">
      <div class="lm-strat-h">${ok.length > 1 || m === 'minimum' ? label[m] : 'With the extra amount'}${best && best.m === m && m !== 'minimum' && ok.length > 1 ? ' <span class="tag">lowest interest</span>' : ''}</div>
      <div class="lm-strat-v"><span>All cards cleared</span><b>${r.never ? 'Never' : fmtD(r.debtFree, { month: 'short', year: 'numeric' })}</b></div>
      <div class="lm-strat-v"><span>Total interest</span><b>${r.never ? '—' : money(r.interest)}</b></div>
      ${m !== 'minimum' && !r.never && !base.never ? `<div class="lm-strat-v save"><span>vs current repayments</span><b>${money(base.interest - r.interest)} saved · ${fmtDur(Math.round(dayDiff(r.debtFree, base.debtFree) / FN_DAYS))} sooner</b></div>` : ''}
      ${m !== 'minimum' && ok.length > 1 ? `<ol class="lm-order">${r.order.map(o => `<li>${esc(o.name)} <small>${o.done ? fmtD(o.done, { month: 'short', year: 'numeric' }) : 'never'}</small></li>`).join('')}</ol>` : ''}
    </div>`).join('')}</div>
    <p class="form-note">Strategies assume no new purchases. When a card is cleared, its repayment rolls onto the next target.</p>`;
}
function renderCmControls() {
  const box = $('#cmControls'); if (!box) return;
  const U = cmUi(), l = state.cards.find(x => x.id === U.sel); if (!l) return;
  const rate = cmSpendRate(l.id), own = cmPay(l);
  box.innerHTML = `<div class="lm-ctl-grid">
    <div class="field"><span>Repayment</span><div class="seg" role="group">
      <button type="button" data-cm-mode="mine" class="${U.mode === 'mine' && own ? 'active' : ''}"${own ? '' : ' disabled title="No repayment set for this card in Master Data"'}>Mine · ${own ? money(own) : '—'}</button>
      <button type="button" data-cm-mode="min" class="${U.mode === 'min' || !own ? 'active' : ''}">Minimum only</button></div></div>
    <label class="field"><span>Minimum repayment rule</span><select data-cm="minPct">${[2, 2.5, 3, 5].map(p => `<option value="${p}"${+U.minPct === p ? ' selected' : ''}>${p}% of balance or ${money(25)} a month</option>`).join('')}</select></label>
    <label class="field"><span>Extra repayment each fortnight</span><input data-cm="extra" type="number" inputmode="decimal" min="0" step="10" value="${U.extra || ''}" placeholder="0"></label>
    <label class="field"><span>One-off lump sum</span><input data-cm="lump" type="number" inputmode="decimal" min="0" step="50" value="${U.lump || ''}" placeholder="0"></label>
    <label class="field"><span>Lump sum date</span><input data-cm="lumpDate" type="date" value="${esc(U.lumpDate)}"></label>
    <label class="field"><span>New purchases each fortnight</span><input data-cm="spend" type="number" inputmode="decimal" min="0" step="10" value="${U.spend || ''}" placeholder="0">
      ${rate ? `<button type="button" class="linkish" data-cm-usespend="${rate.perFn.toFixed(2)}">Use statement average · ${money(rate.perFn)}</button>` : ''}</label>
    <label class="field lm-shock"><span>APR stress test <b id="cmShockOut">${U.shock > 0 ? '+' : ''}${(+U.shock).toFixed(2)}%</b></span>
      <input data-cm="shock" type="range" min="-5" max="10" step="0.5" value="${U.shock}"></label>
    <div class="field cm-bt"><label class="check"><input type="checkbox" data-cm="bt"${U.bt ? ' checked' : ''}> Balance transfer</label>
      <div class="cm-bt-row"><label>Months<input data-cm="btMonths" type="number" min="1" max="48" value="${U.btMonths}"></label>
      <label>Promo APR %<input data-cm="btRate" type="number" min="0" max="30" step="0.1" value="${U.btRate}"></label>
      <label>Fee %<input data-cm="btFee" type="number" min="0" max="10" step="0.5" value="${U.btFee}"></label></div></div>
    <div class="lm-ctl-actions"><button type="button" class="btn ghost sm" data-cm-reset>↺ Reset scenario</button></div>
  </div>`;
}
function renderCmDetail(withControls = false) {
  const box = $('#cmResults'); if (!box) return;
  const U = cmUi(), l = state.cards.find(x => x.id === U.sel); if (!l) return;
  if (withControls || !$('#cmControls').children.length) renderCmControls();
  const openYears = new Set([...$$('#lmSched details[open]').map(d => +d.dataset.y), ...(ui.lmOpenYears || [])]);
  ui.lmOpenYears = null;
  const own = cmPay(l);
  const base = amortize(l, cmOpts(l, U, CM_BASE)), scen = amortize(l, cmOpts(l, U));
  const minOnly = amortize(l, cmOpts(l, U, { ...CM_BASE, mode: 'min' }));
  const changes = rateChangesOf(l), first = scen.rows[0];
  const scenOn = U.extra || U.lump || U.shock || U.spend || U.bt || (U.mode === 'min' && own);
  const cost = r => r.interest + (r.fee || 0);   // a balance transfer fee counts as a cost
  const diffInt = cost(base) - cost(scen), diffN = base.n - scen.n;
  const fixed = { ...cmOpts(l, U, { mode: 'mine' }), extra: 0, lump: 0 };
  const terms = [6, 12, 24, 36].map(mo => {
    const n = Math.round(mo * 26 / 12), pay = paymentForTerm(l, fixed, n);
    return { mo, pay, r: amortize(l, { ...fixed, payment: pay }) };
  });
  const lim = cmLimit(l), u = cmUtil(l), to30 = lim ? Math.max(0, (+l.balance) - lim * 0.3) : 0;
  const btAlt = amortize(l, cmOpts(l, U, { bt: !U.bt }));
  const rate = cmSpendRate(l.id);
  const withSpend = rate && !U.spend ? amortize(l, cmOpts(l, U, { spend: rate.perFn })) : null;
  const plus50 = amortize(l, cmOpts(l, U, { extra: (+U.extra || 0) + 50 }));
  const byYear = new Map();
  for (const r of scen.rows) { const y = r.date.getFullYear(); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(r); }
  const firstYear = scen.rows[0]?.date.getFullYear();
  if (!openYears.size && firstYear) openYears.add(firstYear);
  const opt = (label, r, pay, attr = '', cls = '') => `<tr class="${cls}"${attr}>
    <td>${label}</td><td class="num">${pay}</td><td>${r.never ? '<b class="txt-bad">Never</b>' : fmtD(r.payoff, { month: 'short', year: 'numeric' })}</td>
    <td>${fmtDurN(r)}</td><td class="num">${r.never ? '—' : money(r.interest)}</td>
    <td class="num txt-good">${r.never || minOnly.never ? (minOnly.never && !r.never ? 'clears it' : '—') : money(Math.max(0, minOnly.interest - r.interest))}</td></tr>`;
  const spendOn = U.spend > 0;

  box.innerHTML = `
    <section class="lm-kpis small">
      ${kpi(spendOn ? 'Carried balance cleared' : 'Card cleared', scen.never ? 'Never' : fmtD(scen.payoff, { month: 'short', year: 'numeric' }), scen.never ? 'repayment doesn\'t cover interest' + (spendOn ? ' and purchases' : '') : `${scen.n} repayments · ${fmtDur(scen.n)}`, scen.never ? 'bad' : 'good')}
      ${kpi('Interest to pay', scen.never ? '—' : money(scen.interest), scen.never ? '' : `${scen.fee ? `+ ${money(scen.fee)} transfer fee · ` : ''}total repaid ${money(scen.paid, true)}`, 'bad')}
      ${kpi('Repayment / fortnight', first ? money(first.payment + (+U.extra || 0)) : '—', U.mode === 'min' || !own ? `minimum rule: ${U.minPct}% or ${money(25)}/month` : U.extra ? `${money(own)} + ${money(U.extra)} extra` : `${money(own * 26 / 12, true)} a month equivalent`)}
      ${kpi('Utilisation', u == null ? '—' : fmtPct(u, 0), lim ? `${money(l.balance, true)} of ${money(lim, true)} limit` : 'no limit set', utilCls(u))}
      ${kpi('APR now', fmtPct(plannedRateAt(l, changes, todayDate())), U.bt ? `${U.btRate}% for ${U.btMonths} months (transfer)` : changes.length ? `${changes.length} planned change${changes.length === 1 ? '' : 's'}` : 'no planned changes', 'warn')}
      ${scenOn && !scen.never && !base.never ? kpi('Scenario vs your repayment', `${diffInt >= 0 ? 'saves' : 'costs'} ${money(Math.abs(diffInt), true)}`, diffN >= 0 ? fmtDur(diffN) + ' sooner' : fmtDur(-diffN) + ' later', diffInt >= 0 ? 'good' : 'bad') : ''}
    </section>
    <ul class="lm-insights">
      ${first ? `<li>This fortnight the card charges about <b>${money(first.interest)}</b> interest${first.promo ? ' (promo rate)' : ''}, which is ${money(first.interest * 26, true)} a year at today's balance.</li>` : ''}
      <li class="${minOnly.never ? 'txt-bad' : ''}">Paying only the <b>minimum (${U.minPct}%)</b> would ${minOnly.never ? '<b>never clear the card</b> within 50 years' : `take <b>${fmtDur(minOnly.n)}</b> and cost <b>${money(minOnly.interest)}</b> in interest`}.${own && !base.never ? ` Your ${money(own)} a fortnight clears it in ${fmtDur(base.n)}${minOnly.never ? '' : `, saving ${money(minOnly.interest - base.interest)}`}.` : ''}</li>
      ${!plus50.never && !scen.never && plus50.n < scen.n ? `<li>Each extra <b>${money(50, true)} a fortnight</b> saves <b>${money(scen.interest - plus50.interest)}</b> and clears it <b>${fmtDur(scen.n - plus50.n)}</b> sooner.</li>` : ''}
      ${lim && u >= 30 ? `<li>Paying down <b>${money(to30)}</b> brings utilisation under 30%, which lenders and credit scores favour.</li>` : ''}
      ${!btAlt.never && !scen.never ? `<li>${U.bt ? 'Without the' : 'A'} <b>${U.btMonths}-month balance transfer at ${U.btRate}%</b> (${U.btFee}% fee = ${money((+l.balance) * U.btFee / 100)})${U.bt ? ' you would pay' : ' would'} ${(U.bt ? cost(btAlt) - cost(scen) : cost(scen) - cost(btAlt)) >= 0 ? `${U.bt ? '' : 'save '}<b>${money(Math.abs(cost(scen) - cost(btAlt)))}</b>${U.bt ? ' more' : ''}` : `${U.bt ? '' : 'cost '}<b>${money(Math.abs(cost(scen) - cost(btAlt)))}</b>${U.bt ? ' less' : ' more'}`} in interest and fees. ${U.bt ? '' : 'Clear it before the promo ends or the standard rate applies.'}</li>` : ''}
      ${withSpend ? `<li>Your statements show about <b>${money(rate.perFn)}</b> of new purchases a fortnight. Keeping that up, ${withSpend.never ? '<b class="txt-bad">the balance never clears</b> at this repayment' : `the carried balance clears <b>${fmtD(withSpend.payoff, { month: 'short', year: 'numeric' })}</b> instead of ${fmtD(scen.payoff, { month: 'short', year: 'numeric' })}`}. <button type="button" class="linkish" data-cm-usespend="${rate.perFn.toFixed(2)}">Add it to the scenario</button></li>` : ''}
      ${scen.never && first ? `<li class="txt-bad">At ${fmtPct(first.rate)} the repayment of ${money(first.payment)} doesn't cover the interest${spendOn ? ' and new purchases' : ''} (${money(first.interest + (first.spend || 0))}), so the balance grows.</li>` : ''}
    </ul>
    <div class="lm-grid2">
      <div><div class="lm-card-h"><h4>Balance over time</h4><span class="lm-legend"><span><i style="background:var(--accent)"></i>Scenario</span><span><i class="dash"></i>Your repayment</span><span><i style="background:var(--warn)"></i>APR</span></span></div><div class="lm-chart" id="cmChartCard"></div></div>
      <div><div class="lm-card-h"><h4>Principal vs interest by year</h4><span class="lm-legend"><span><i style="background:var(--good)"></i>Principal</span><span><i style="background:var(--loan)"></i>Interest</span></span></div><div class="lm-chart" id="cmChartYears"></div></div>
    </div>
    <h4>Repayment options</h4>
    <div class="lm-table-wrap"><table class="lm-table cm-opts">
      <thead><tr><th>Option</th><th>Per fortnight</th><th>Cleared</th><th>Takes</th><th>Interest</th><th>Saved vs minimum</th></tr></thead>
      <tbody>
        ${opt(`Minimum only (${U.minPct}%)`, minOnly, first ? `from ${money(minOnly.pay)}` : '—', '', 'muted-row')}
        ${own ? opt('Your repayment', base, money(own)) : ''}
        ${scenOn ? opt('This scenario', scen, money(scen.pay + (+U.extra || 0)), '', 'sel') : ''}
        ${terms.map(t => opt(`Clear in ${t.mo} months`, t.r, money(t.pay), own ? ` data-cm-term="${t.pay.toFixed(2)}" tabindex="0" title="Use this repayment in the scenario"` : '')).join('')}
      </tbody></table></div>
    ${own ? '<p class="form-note">Click a "Clear in" row to add the difference as an extra repayment.</p>' : ''}
    <div class="lm-rates">
      <h4>Planned APR changes</h4>
      <p class="form-note">For promotional rates ending, a rate rise or a negotiated cut. A change applies from the repayment on or after its date. You can also edit the rate on any repayment in the schedule. Changes are saved with the card.</p>
      <div class="lm-rate-list">${changes.length ? changes.map(c => `<span class="chip lm-rc">from <b>${fmtD(c.d)}</b>: <b>${fmtPct(c.rate)}</b><button type="button" data-lm-rmrate="${c.date}" aria-label="Remove change on ${fmtD(c.d)}">✕</button></span>`).join('') : `<span class="muted">None. Every repayment uses today's ${fmtPct(l.rate)}.</span>`}</div>
      <div class="lm-rate-add">
        <label class="field"><span>From date</span><input id="lmRcDate" type="date" value="${first ? isoDate(addDays(first.date, 13 * FN_DAYS)) : ''}"></label>
        <label class="field"><span>New APR %</span><input id="lmRcRate" type="number" inputmode="decimal" min="0" max="60" step="0.05" value="${(+l.rate || 0).toFixed(2)}"></label>
        <button type="button" class="btn primary sm" data-lm-addrate>＋ Add change</button>
      </div>
    </div>
    <div class="lm-sched-h"><h4>Repayment schedule · fortnightly${U.shock ? ` <span class="lm-flag">stress ${U.shock > 0 ? '+' : ''}${(+U.shock).toFixed(2)}% applied</span>` : ''}</h4>
      <div class="lm-sched-actions"><button type="button" class="btn ghost sm" data-lm-years="open">Expand all</button><button type="button" class="btn ghost sm" data-lm-years="close">Collapse all</button><button type="button" class="btn ghost sm" data-lm-csv>⤓ CSV</button></div></div>
    <div class="lm-sched" id="lmSched">${[...byYear].map(([y, rows]) => {
      const t = rows.reduce((o, r) => (o.int += r.interest, o.pr += r.principal, o.sp += r.spend || 0, o.cash += r.cash, o), { int: 0, pr: 0, sp: 0, cash: 0 });
      return `<details data-y="${y}"${openYears.has(y) ? ' open' : ''}>
        <summary><span class="lm-y">${y}</span><span>${rows.length} repayments</span><span>Paid <b>${money(t.cash, true)}</b></span>${spendOn ? `<span>Purchases <b>${money(t.sp, true)}</b></span>` : ''}<span>Interest <b class="txt-bad">${money(t.int, true)}</b></span><span>Balance <b>${money(rows[rows.length - 1].closing, true)}</b></span></summary>
        <div class="lm-table-wrap"><table class="lm-table lm-amort"><thead><tr><th>#</th><th>Date</th><th>APR %</th><th>Opening</th>${spendOn ? '<th>Purchases</th>' : ''}<th>Repayment</th><th>Extra</th><th>Interest</th><th>Principal</th><th>Closing</th><th>Total interest</th></tr></thead>
        <tbody>${rows.map(r => `<tr class="${r.changed ? 'rc' : ''}${r.principal < 0 ? ' neg' : ''}${r.promo ? ' promo' : ''}">
          <td>${r.n}</td><td>${fmtD(r.date, { day: 'numeric', month: 'short', year: '2-digit' })}</td>
          <td>${r.promo ? `<span class="cm-promo">${fmtPct(r.rate)} promo</span>` : `<input class="lm-rate" type="number" inputmode="decimal" min="0" max="60" step="0.05" value="${r.planned.toFixed(2)}" data-lm-rate="${isoDate(r.date)}" aria-label="APR from repayment ${r.n}">${U.shock ? `<small>${fmtPct(r.rate)}</small>` : ''}`}</td>
          <td class="num">${money(r.opening)}</td>${spendOn ? `<td class="num">${money(r.spend)}</td>` : ''}<td class="num">${money(r.payment)}</td><td class="num">${r.extra ? money(r.extra) : ''}</td>
          <td class="num txt-bad">${money(r.interest)}</td><td class="num txt-good">${money(r.principal)}</td><td class="num"><b>${money(r.closing)}</b></td><td class="num muted">${money(r.cum)}</td></tr>`).join('')}</tbody></table></div>
      </details>`;
    }).join('')}${scen.never ? `<p class="txt-bad">Schedule stops after 50 years: the balance never reaches zero at this repayment.</p>` : ''}</div>`;
  drawLoanLines($('#cmChartCard'), base, scen);
  drawYearBars($('#cmChartYears'), scen.rows);
  ui.lmLast = { l, scen };
}
function renderCmImport() {
  const box = $('#cmImport'); if (!box) return;
  const U = impUi(), imp = U.imp, bank = ui.page === 'bills';
  if (!imp) { box.innerHTML = ''; return; }
  const { txns, skipped } = cmBuild(imp);
  const ncol = Math.max(...imp.rows.slice(0, 40).map(r => r.length));
  const sample = imp.rows[imp.headerRow + 1] || [];
  const colName = i => (imp.header?.[i] ? imp.header[i] : `Column ${i + 1}`) + (sample[i] ? ` · e.g. ${sample[i].slice(0, 24)}` : '');
  const sel = (k, allowNone) => `<select data-cm-map="${k}">${allowNone ? `<option value="-1">— none —</option>` : ''}${[...Array(ncol).keys()].map(i => `<option value="${i}"${imp.cols[k] === i ? ' selected' : ''}>${esc(colName(i))}</option>`).join('')}</select>`;
  const useDC = imp.cols.amt < 0;
  const spent = txns.filter(t => t.amt > 0).reduce((s, t) => s + t.amt, 0), credits = -txns.filter(t => t.amt < 0).reduce((s, t) => s + t.amt, 0);
  const cards = cmCards();
  box.innerHTML = `<div class="cm-imp">
    <div class="cm-imp-h"><h4>Import “${esc(imp.file)}”</h4><span class="muted">${imp.rows.length - imp.headerRow - 1} rows${imp.hasHeader ? ' · header found' : ' · no header row'}</span></div>
    <div class="cm-map">
      ${bank ? `<label class="field"><span>Bank account</span><select data-cm-imp="cardId"><option value="">Not linked to an account</option>${state.inflows.map(c => `<option value="${c.id}"${c.id === imp.cardId ? ' selected' : ''}>🏦 ${esc(c.name)}</option>`).join('')}</select></label>`
        : `<label class="field"><span>Card</span><select data-cm-imp="cardId"><option value="">Not linked to a card</option>${cards.map(c => `<option value="${c.id}"${c.id === imp.cardId ? ' selected' : ''}>💳 ${esc(c.name)}</option>`).join('')}</select></label>`}
      <label class="field"><span>Date column</span>${sel('date')}</label>
      <label class="field"><span>Date order</span><select data-cm-imp="fmt"><option value="dmy"${imp.fmt === 'dmy' ? ' selected' : ''}>Day / month / year</option><option value="mdy"${imp.fmt === 'mdy' ? ' selected' : ''}>Month / day / year</option></select></label>
      <label class="field"><span>Description column</span>${sel('desc')}</label>
      <label class="field"><span>Amounts</span><select data-cm-imp="amode"><option value="one"${useDC ? '' : ' selected'}>One amount column</option><option value="two"${useDC ? ' selected' : ''}>Separate debit &amp; credit</option></select></label>
      ${useDC ? `<label class="field"><span>Debit (${bank ? 'money out' : 'purchases'})</span>${sel('debit', true)}</label><label class="field"><span>Credit (${bank ? 'money in' : 'payments'})</span>${sel('credit', true)}</label>`
        : `<label class="field"><span>Amount column</span>${sel('amt')}</label>
      <label class="field"><span>${bank ? 'Money out appears as' : 'Purchases appear as'}</span><select data-cm-imp="sign"><option value="pos"${imp.sign === 'pos' ? ' selected' : ''}>Positive amounts</option><option value="neg"${imp.sign === 'neg' ? ' selected' : ''}>Negative amounts</option></select></label>`}
      <label class="field"><span>Bank category (optional)</span>${sel('cat', true)}</label>
    </div>
    <div class="cm-imp-sum">${txns.length ? `<b>${txns.length}</b> transactions · ${fmtD(parseYMD(txns[0].d))} – ${fmtD(parseYMD(txns[txns.length - 1].d))} · ${bank ? 'money out' : 'purchases'} <b class="txt-bad">${money(spent)}</b> · ${bank ? 'money in' : 'payments &amp; refunds'} <b class="txt-good">${money(credits)}</b>${skipped ? ` · <span class="txt-warn">${skipped} row${skipped === 1 ? '' : 's'} skipped</span>` : ''}` : '<span class="txt-bad">No transactions read with this mapping.</span>'}</div>
    ${txns.length ? `<div class="lm-table-wrap"><table class="lm-table cm-preview"><thead><tr><th>Date</th><th>Description</th><th>Merchant</th><th>${bank ? 'Bill' : 'Category'}</th><th>Amount</th></tr></thead>
      <tbody>${txns.slice(0, 8).map(t => { const c = CM_CAT[cmCatOf(t)], b = bank && t.amt > 0 ? state.bills.find(x => billTextMatch(x, t.desc)) : null;
        return `<tr><td>${fmtD(parseYMD(t.d), { day: 'numeric', month: 'short', year: '2-digit' })}</td><td class="cm-desc">${esc(t.desc)}</td><td>${esc(cmMerchant(t.desc))}</td><td>${bank ? (b ? `<span class="cm-cat" style="--c:${catOf(b).color}">${esc(b.icon || '🧾')} ${esc(b.name)}</span>` : '<small class="muted">—</small>') : `<span class="cm-cat" style="--c:${c.color}">${c.icon} ${c.name}</span>`}</td><td class="num ${t.amt < 0 ? 'txt-good' : ''}">${money(t.amt)}</td></tr>`; }).join('')}</tbody></table></div>
      ${txns.length > 8 ? `<small class="muted">…and ${txns.length - 8} more</small>` : ''}` : ''}
    <div class="cm-imp-actions"><button type="button" class="btn ghost sm" data-cm-cancel>Cancel</button><button type="button" class="btn primary sm" data-cm-commit${txns.length ? '' : ' disabled'}>Import &amp; analyse</button></div>
  </div>`;
}
function renderCmAnalysis(all = cmTxns()) {
  const box = $('#cmAnalysisBody'); if (!box) return;
  const U = cmUi(), cards = cmCards();
  if (!state.statements.length) {
    box.innerHTML = `<p class="muted cm-note">No statements yet. Download a CSV of transactions from your card's online banking and drop it above, or use <b>Load demo</b> to see sample statements.</p>`;
    return;
  }
  const cardIds = new Set(state.statements.map(s => s.cardId || 'none'));
  if (U.aCard !== 'all' && !cardIds.has(U.aCard)) U.aCard = 'all';
  const tx = all.filter(t => U.aCard === 'all' || (t.card || 'none') === U.aCard);
  const P = cmPeriods(tx, U.aCard);
  const valid = U.aPeriod === 'latest' || U.aPeriod === 'all' || P.stmts.some(s => 'stmt:' + s.id === U.aPeriod) || P.months.some(m => 'm:' + m === U.aPeriod);
  if (!valid) U.aPeriod = 'latest';
  const R = cmRange(U, tx, P);
  const cardName = id => (id ? state.cards.find(l => l.id === id)?.name || 'Removed card' : 'Not linked');
  const filters = `<div class="cm-filters">
    <label class="field"><span>Card</span><select data-cm-a="aCard"><option value="all">All cards</option>${[...cardIds].map(id => `<option value="${id}"${U.aCard === id ? ' selected' : ''}>${esc(cardName(id === 'none' ? '' : id))}</option>`).join('')}</select></label>
    <label class="field"><span>Period</span><select data-cm-a="aPeriod">
      <option value="latest"${U.aPeriod === 'latest' ? ' selected' : ''}>Latest statement</option>
      <option value="all"${U.aPeriod === 'all' ? ' selected' : ''}>All statements</option>
      <optgroup label="Statements">${P.stmts.map(s => `<option value="stmt:${s.id}"${U.aPeriod === 'stmt:' + s.id ? ' selected' : ''}>${esc(s.file)} (${fmtD(parseYMD(s.from), { day: 'numeric', month: 'short' })} – ${fmtD(parseYMD(s.to), { day: 'numeric', month: 'short', year: '2-digit' })})</option>`).join('')}</optgroup>
      <optgroup label="Months">${P.months.map(m => `<option value="m:${m}"${U.aPeriod === 'm:' + m ? ' selected' : ''}>${fmtD(parseYMD(m + '-01'), { month: 'long', year: 'numeric' })}</option>`).join('')}</optgroup>
    </select></label></div>`;
  if (!R) { box.innerHTML = filters + '<p class="muted">No transactions for this card.</p>'; return; }
  const { from, to } = R, days = dayDiff(from, to) + 1;
  const cur = tx.filter(t => t.date >= from && t.date <= to);
  const S = cmSummary(cur);
  const pFrom = addDays(from, -days), pTo = addDays(from, -1);
  const prevTx = tx.filter(t => t.date >= pFrom && t.date <= pTo);
  const hasPrev = prevTx.length > 0 && tx[tx.length - 1].date <= addDays(pFrom, 3);
  const PS = hasPrev ? cmSummary(prevTx) : null;
  const prevCat = new Map((PS?.cats || []).map(c => [c.id, c.total]));
  const recurring = cmRecurring(tx);
  const unusual = cmUnusual(S.debits), dupes = cmDupes(S.debits);
  const subsYear = recurring.reduce((s, r) => s + r.yearly, 0);
  const purchases = S.debits.filter(t => t.cat !== 'fees');
  const largest = [...purchases].sort((a, b) => b.amt - a.amt)[0];
  const topCat = S.cats.find(c => c.id !== 'fees');
  const delta = PS ? S.spent - PS.spent : 0;
  const fresh = U.fresh && state.statements.find(s => s.id === U.fresh.id);
  const q = U.q.trim().toLowerCase();
  const list = cur.filter(t => (!U.qCat || t.cat === U.qCat) && (!q || t.desc.toLowerCase().includes(q) || t.merchant.toLowerCase().includes(q)));
  const recatOpts = c => CM_CATS.filter(x => x.id !== 'payment').map(x => `<option value="${x.id}"${x.id === c ? ' selected' : ''}>${x.icon} ${x.name}</option>`).join('');
  const multiCard = U.aCard === 'all' && cardIds.size > 1;

  box.innerHTML = `${filters}
    ${fresh ? `<div class="cm-fresh"><span>✅</span><div><b>${esc(fresh.file)} imported and analysed.</b> ${U.fresh.added} new transaction${U.fresh.added === 1 ? '' : 's'}${U.fresh.dup ? `, ${U.fresh.dup} already imported from an earlier statement (counted once)` : ''}${U.fresh.skipped ? `, ${U.fresh.skipped} unreadable row${U.fresh.skipped === 1 ? '' : 's'} skipped` : ''}.</div><button type="button" class="up-close" data-cm-fresh aria-label="Dismiss">✕</button></div>` : ''}
    <div class="cm-period"><b>${esc(R.label)}</b> · ${fmtD(from)} – ${fmtD(to)} · ${days} days${hasPrev ? ` · compared with the ${days} days before` : ''}</div>
    <section class="lm-kpis small">
      ${kpi('Spent', money(S.spent), PS ? `${delta >= 0 ? '▲' : '▼'} ${money(Math.abs(delta), true)} (${PS.spent ? Math.abs(delta / PS.spent * 100).toFixed(0) : '—'}%) vs before` : `${S.debits.length} purchases`, PS ? (delta > 0 ? 'bad' : 'good') : '')}
      ${kpi('Per day', money(S.spent / days), `${money(S.spent / days * 14, true)} a fortnight`)}
      ${kpi('Average purchase', money(purchases.length ? sumAmt(purchases) / purchases.length : 0), `${purchases.length} transactions`)}
      ${kpi('Payments & refunds', money(S.paid), `${S.credits.length} credits`, 'good')}
      ${kpi('Interest & fees', money(S.fees), S.fees ? 'avoidable by paying in full' : 'none charged', S.fees ? 'bad' : 'good')}
      ${largest ? kpi('Largest purchase', money(largest.amt), `${esc(largest.merchant)} · ${fmtD(largest.date, { day: 'numeric', month: 'short' })}`, 'warn') : ''}
    </section>
    <ul class="lm-insights">
      ${topCat ? `<li><b>${CM_CAT[topCat.id].icon} ${CM_CAT[topCat.id].name}</b> is the biggest category at <b>${money(topCat.total)}</b> (${(topCat.total / S.spent * 100).toFixed(0)}% of spending)${prevCat.has(topCat.id) ? `, ${topCat.total >= prevCat.get(topCat.id) ? 'up' : 'down'} ${money(Math.abs(topCat.total - prevCat.get(topCat.id)), true)} on the previous period` : ''}.</li>` : ''}
      ${S.merchants[0] ? `<li>Most money went to <b>${esc(S.merchants[0].name)}</b>: ${money(S.merchants[0].total)} over ${S.merchants[0].n} visit${S.merchants[0].n === 1 ? '' : 's'}.</li>` : ''}
      ${PS ? (() => { const moves = CM_CATS.map(c => ({ c, d: (S.cats.find(x => x.id === c.id)?.total || 0) - (prevCat.get(c.id) || 0) })).filter(x => x.c.id !== 'payment').sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).filter(x => Math.abs(x.d) >= 20).slice(0, 2);
        return moves.length ? `<li>Biggest changes vs the previous ${days} days: ${moves.map(m => `<b>${m.c.name}</b> ${m.d > 0 ? '+' : '−'}${money(Math.abs(m.d), true)}`).join(', ')}.</li>` : ''; })() : ''}
      ${recurring.length ? `<li><b>${recurring.length} recurring charge${recurring.length === 1 ? '' : 's'}</b> found, costing about <b>${money(subsYear, true)} a year</b>. See the list below.</li>` : ''}
      ${S.fees ? `<li class="txt-bad">You paid <b>${money(S.fees)}</b> in interest and fees in this period. Paying the full statement balance by the due date avoids purchase interest.</li>` : ''}
      ${dupes.length ? `<li class="txt-warn">Possible duplicate charge${dupes.length === 1 ? '' : 's'}: ${dupes.map(t => `<b>${esc(t.merchant)}</b> ${money(t.amt)} on ${fmtD(t.date, { day: 'numeric', month: 'short' })}`).join(', ')}. Check with the merchant or your bank.</li>` : ''}
      ${unusual.length ? `<li>Unusually large: ${unusual.map(t => `<b>${esc(t.merchant)}</b> ${money(t.amt)} (${CM_CAT[t.cat].name})`).join(', ')}.</li>` : ''}
    </ul>
    <div class="cm-grid">
      <div class="cm-cats"><h4>Where it went</h4>
        <div class="cm-donut-wrap"><div class="cm-donut" id="cmDonut"></div>
        <div class="lm-table-wrap cm-cat-table"><table class="lm-table"><thead><tr><th>Category</th><th>Spent</th><th>Share</th>${PS ? '<th>vs before</th>' : ''}</tr></thead><tbody>
          ${S.cats.map(c => { const k = CM_CAT[c.id], p = prevCat.get(c.id) || 0, d = c.total - p; return `<tr data-cm-cat="${c.id}" tabindex="0" title="Show these transactions" class="${U.qCat === c.id ? 'sel' : ''}">
            <td><span class="cm-sw" style="background:${k.color}"></span>${k.icon} ${k.name} <small>${c.n}</small></td><td class="num">${money(c.total)}</td><td class="num">${(c.total / S.spent * 100).toFixed(0)}%</td>
            ${PS ? `<td class="num ${d > 1 ? 'txt-bad' : d < -1 ? 'txt-good' : 'muted'}">${Math.abs(d) < 1 ? '—' : (d > 0 ? '+' : '−') + money(Math.abs(d), true)}</td>` : ''}</tr>`; }).join('')}
        </tbody></table></div></div></div>
      <div><div class="lm-card-h"><h4>Spending over time</h4><span class="lm-legend" id="cmBarsLegend"></span></div><div class="lm-chart" id="cmBars"></div>
        <h4>By day of week <small class="muted">average per day</small></h4><div class="lm-chart" id="cmWeek"></div></div>
    </div>
    <div class="lm-grid2">
      <div><h4>Top merchants</h4><div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Merchant</th><th>Visits</th><th>Spent</th><th>Share</th></tr></thead><tbody>
        ${S.merchants.slice(0, 10).map(m => `<tr><td><span class="lm-name">${CM_CAT[m.cat].icon} ${esc(m.name)}</span><small>${CM_CAT[m.cat].name}</small></td><td class="num">${m.n}</td><td class="num">${money(m.total)}</td>
          <td><div class="lm-share"><i style="width:${(m.total / S.merchants[0].total * 100).toFixed(1)}%"></i></div><small>${(m.total / S.spent * 100).toFixed(0)}%</small></td></tr>`).join('')}
      </tbody></table></div></div>
      <div><h4>Recurring charges &amp; subscriptions</h4>${recurring.length ? `<div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Merchant</th><th>Every</th><th>Amount</th><th>Per year</th><th>Last</th></tr></thead><tbody>
        ${recurring.map(r => `<tr><td><span class="lm-name">${CM_CAT[r.cat].icon} ${esc(r.name)}</span><small>${r.n} charges</small></td><td>${r.cadence}</td><td class="num">${money(r.amt)}</td><td class="num"><b>${money(r.yearly)}</b></td><td>${fmtD(r.last, { day: 'numeric', month: 'short' })}</td></tr>`).join('')}
        <tr class="cm-total"><td colspan="3">Total</td><td class="num"><b>${money(subsYear)}</b></td><td></td></tr></tbody></table></div>`
        : '<p class="muted cm-note">None found yet. Recurring charges show up once a merchant charges a similar amount at least twice at a regular interval, so upload a few months of statements.</p>'}</div>
    </div>
    <div class="cm-tx-h"><h4>Transactions <small class="muted">${list.length} of ${cur.length}</small></h4>
      <div class="cm-tx-filters"><input type="search" data-cm-a="q" placeholder="Search merchant or description" value="${esc(U.q)}">
        <select data-cm-a="qCat"><option value="">All categories</option>${CM_CATS.map(c => `<option value="${c.id}"${U.qCat === c.id ? ' selected' : ''}>${c.icon} ${c.name}</option>`).join('')}</select></div></div>
    <div class="lm-table-wrap"><table class="lm-table cm-tx"><thead><tr><th>Date</th><th>Merchant</th>${multiCard ? '<th>Card</th>' : ''}<th>Category</th><th>Amount</th></tr></thead><tbody>
      ${list.slice(0, U.show).map(t => `<tr><td>${fmtD(t.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
        <td><span class="lm-name">${esc(t.merchant)}</span><small class="cm-desc">${esc(t.desc)}</small></td>${multiCard ? `<td><small>${esc(cardName(t.card))}</small></td>` : ''}
        <td>${t.amt < 0 ? `<span class="cm-cat" style="--c:${CM_CAT.payment.color}">↩️ Payment / refund</span>` : `<select class="cm-recat" data-cm-recat="${esc(t.key)}" aria-label="Category for ${esc(t.merchant)}" style="--c:${CM_CAT[t.cat].color}">${recatOpts(t.cat)}</select>`}</td>
        <td class="num ${t.amt < 0 ? 'txt-good' : ''}">${money(t.amt)}</td></tr>`).join('')}
    </tbody></table></div>
    ${list.length > U.show ? `<button type="button" class="btn ghost sm cm-more" data-cm-more>Show ${Math.min(100, list.length - U.show)} more</button>` : ''}
    <p class="form-note">Changing a category applies to every transaction from that merchant, now and in future uploads.</p>
    <h4>Uploaded statements</h4>
    <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>File</th><th>Card</th><th>Period</th><th>Transactions</th><th>Purchases</th><th>Uploaded</th><th></th></tr></thead><tbody>
      ${[...state.statements].sort((a, b) => (b.to || '').localeCompare(a.to || '')).map(s => `<tr><td><span class="lm-name">📄 ${esc(s.file)}</span></td><td>${esc(cardName(s.cardId))}</td>
        <td>${fmtD(parseYMD(s.from), { day: 'numeric', month: 'short' })} – ${fmtD(parseYMD(s.to), { day: 'numeric', month: 'short', year: 'numeric' })}</td><td class="num">${s.txns.length}</td>
        <td class="num">${money(s.txns.filter(t => t.amt > 0).reduce((x, t) => x + +t.amt, 0))}</td><td>${s.uploadedAt ? fmtD(new Date(s.uploadedAt)) : '—'}</td>
        <td><button type="button" class="btn ghost sm" data-cm-view="${s.id}">Analyse</button> <button type="button" class="btn ghost sm danger" data-cm-delstmt="${s.id}" aria-label="Delete statement ${esc(s.file)}">✕</button></td></tr>`).join('')}
    </tbody></table></div>`;
  if (S.cats.length) drawDonut($('#cmDonut'), S.cats, S.spent);
  const bars = drawSpendBars($('#cmBars'), cur, from, to);
  $('#cmBarsLegend').innerHTML = bars.keys.map(k => `<span><i style="background:${bars.color(k)}"></i>${k === 'rest' ? 'Other' : CM_CAT[k].name}</span>`).join('') + `<span class="muted">per ${bars.unit}</span>`;
  drawWeekdays($('#cmWeek'), cur, from, to);
}
function wireCardManager() {
  const root = $('#tools'), on = () => ui.page === 'cards';
  let t;
  const later = fn => { clearTimeout(t); t = setTimeout(fn, 160); };
  const refreshAnalysis = (keepFocus) => {
    const f = keepFocus && document.activeElement, pos = f?.selectionStart;
    renderCmAnalysis();
    if (f?.dataset.cmA) { const n = $(`[data-cm-a="${f.dataset.cmA}"]`); if (n) { n.focus(); if (pos != null && n.setSelectionRange) n.setSelectionRange(pos, pos); } }
  };
  root.addEventListener('input', e => {
    if (!on()) return;
    const U = cmUi(), d = e.target.dataset;
    if (d.cm) {
      const k = d.cm;
      if (k === 'bt') return;
      U[k] = k === 'lumpDate' ? e.target.value : +e.target.value || 0;
      if (k === 'shock') $('#cmShockOut').textContent = `${U.shock > 0 ? '+' : ''}${U.shock.toFixed(2)}%`;
      if (k === 'minPct') U.minPct ||= 2;
      later(() => renderCmDetail());
    } else if (e.target.id === 'cmBudget') { U.budget = +e.target.value || 0; later(renderCmStrategy); }
    else if (d.cmA === 'q') { U.q = e.target.value; U.show = 60; later(() => refreshAnalysis(true)); }
  });
  root.addEventListener('change', e => {
    if (!on()) return;
    const U = cmUi(), d = e.target.dataset;
    if (d.cm === 'bt') { U.bt = e.target.checked; renderCmDetail(); }
    else if (d.cm === 'minPct') { U.minPct = +e.target.value || 2; renderCardManager(); }
    else if (d.lmRate) { const l = state.cards.find(x => x.id === U.sel); if (l) setRateChange(l, d.lmRate, parseFloat(e.target.value)); }
    else if (d.cmA && d.cmA !== 'q') { U[d.cmA] = e.target.value; U.show = 60; if (d.cmA === 'aCard') U.aPeriod = 'latest'; U.fresh = null; refreshAnalysis(); }
    else if (d.cmRecat) {
      state.settings.merchantCats = { ...(state.settings.merchantCats || {}), [d.cmRecat]: e.target.value };
      persist(() => Store.saveSettings(state.settings));
      refreshAnalysis();
      toast('Category updated for that merchant');
      logActivity('🏷️', `Merchant "${d.cmRecat}" now categorised as ${CM_CAT[e.target.value]?.name || e.target.value}`, '#/cards');
    }
  });
  root.addEventListener('click', e => {
    if (!on()) return;
    const U = cmUi(), l = () => state.cards.find(x => x.id === U.sel);
    const b = e.target.closest('[data-cm-sel],[data-lm-edit],[data-cm-mode],[data-cm-reset],[data-cm-usespend],[data-cm-term],[data-lm-rmrate],[data-lm-addrate],[data-lm-years],[data-lm-csv],[data-cm-cat],[data-cm-more],[data-cm-view],[data-cm-delstmt],[data-cm-fresh]');
    if (!b) return;
    const d = b.dataset;
    if (d.cmSel) {
      if (U.sel === d.cmSel) return;
      U.sel = d.cmSel;
      $$('[data-cm-sel]').forEach(x => x.classList.toggle(x.tagName === 'TR' ? 'sel' : 'active', x.dataset.cmSel === U.sel));
      $$('#lmSched details').forEach(x => x.removeAttribute('open'));
      renderCmDetail(true);
      if (b.tagName === 'TR') $('#cmDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (d.lmEdit) openEditorFor(d.lmEdit);
    else if (d.cmMode) { U.mode = d.cmMode; renderCmDetail(true); }
    else if ('cmReset' in d) { Object.assign(U, { extra: 0, lump: 0, lumpDate: '', shock: 0, spend: 0, mode: 'mine', bt: false }); renderCmDetail(true); }
    else if (d.cmUsespend) { U.spend = Math.round(+d.cmUsespend * 100) / 100; renderCmDetail(true); }
    else if (d.cmTerm) { const x = l(); if (x) { U.mode = 'mine'; U.extra = Math.max(0, Math.ceil(+d.cmTerm - cmPay(x))); renderCmDetail(true); } }
    else if (d.lmRmrate) { const x = l(); if (x) removeRateChange(x, d.lmRmrate); }
    else if ('lmAddrate' in d) {
      const x = l(), iso = $('#lmRcDate').value, r = parseFloat($('#lmRcRate').value);
      if (!iso) return toast('Pick the date the new rate starts', 'error');
      if (x) setRateChange(x, iso, r);
    } else if (d.lmYears) $$('#lmSched details').forEach(x => (d.lmYears === 'open' ? x.setAttribute('open', '') : x.removeAttribute('open')));
    else if ('lmCsv' in d) lmCsv();
    else if (d.cmCat) { U.qCat = U.qCat === d.cmCat ? '' : d.cmCat; U.show = 60; renderCmAnalysis(); $('.cm-tx-h')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if ('cmMore' in d) { U.show += 100; renderCmAnalysis(); }
    else if (d.cmView) { const s = state.statements.find(x => x.id === d.cmView); U.aCard = s?.cardId || 'none'; U.aPeriod = 'stmt:' + d.cmView; U.fresh = null; renderCmAnalysis(); $('#cmAnalysis').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (d.cmDelstmt) cmDeleteStatement(d.cmDelstmt);
    else if ('cmFresh' in d) { U.fresh = null; renderCmAnalysis(); }
  });
}

// sample statements for the demo: three months of everyday spending on a card
function demoStatements(cardId, other) {
  let seed = 20261207;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const t = todayDate(), stmts = [];
  const shops = [
    [['FRESHMART SUPERMARKET 1123 SYDNEY NS', 'GREENLEAF GROCER BONDI', 'WOOLWORTHS 3315 RANDWICK'], 35, 150, 1.2],
    [['BEAN THERE CAFE SURRY HILLS', 'SQ *LITTLE LANE ESPRESSO', 'UBER *EATS HELP.UBER.COM', 'GOLDEN DUMPLING HOUSE', 'PIZZA CORNER NEWTOWN'], 6, 55, 1.8],
    [['CITY FUEL 0412 ALEXANDRIA', 'AMPOL MASCOT 3021', 'LINKT SYDNEY TOLL'], 20, 85, 0.6],
    [['KMART 1043 EASTGARDENS', 'BUNNINGS 7721 ALEXANDRIA', 'AMAZON MARKETPLACE AU', 'COTTON ON MEGA PITT ST', 'OFFICEWORKS 0611'], 15, 180, 0.45],
    [['CITYSIDE PHARMACY', 'HARBOUR DENTAL CLINIC', 'PRICELINE PHARMACY 0412'], 12, 120, 0.2],
    [['HOYTS CINEMAS BROADWAY', 'TICKETEK SYDNEY', 'STEAM PURCHASE'], 18, 95, 0.25],
  ];
  const card = (id, monthsBack, scale) => {
    for (let mb = monthsBack; mb >= 1; mb--) {
      const from = new Date(t.getFullYear(), t.getMonth() - mb, 12), to = new Date(t.getFullYear(), t.getMonth() - mb + 1, 11);
      const txns = [];
      for (let d = from; d <= to; d = addDays(d, 1)) {
        for (const [names, lo, hi, perWeek] of shops) {
          const busy = d.getDay() === 0 || d.getDay() === 6 ? 1.5 : 0.85;
          if (rnd() < perWeek / 7 * busy * scale) txns.push({ d: isoDate(d), desc: pick(names), amt: Math.round((lo + rnd() * (hi - lo)) * 100) / 100 });
        }
      }
      const at = day => isoDate(new Date(from.getFullYear(), from.getMonth(), from.getDate() + day));
      if (scale > 0.5) txns.push({ d: at(3), desc: 'STREAMFLIX.COM SUBSCRIPTION', amt: 22.99 }, { d: at(9), desc: 'TUNEBOX PREMIUM SYDNEY', amt: 13.99 },
        { d: at(15), desc: 'CLOUDVAULT STORAGE', amt: 4.49 }, { d: at(20), desc: 'PULSE FITNESS MEMBERSHIP', amt: 32.95 },
        { d: at(6), desc: 'MOBILE PLAN PREPAID RECHARGE', amt: 45 });
      txns.push({ d: at(17), desc: 'PAYMENT RECEIVED - THANK YOU', amt: -Math.round(1150 * scale) },
        { d: at(29), desc: 'INTEREST CHARGED ON PURCHASES', amt: Math.round(58 * scale * 100) / 100 });
      if (mb === 2 && scale > 0.5) txns.push({ d: at(11), desc: 'SKYLINE AIR BOOKING 0099', amt: 486.4 }, { d: at(12), desc: 'HARBOURVIEW HOTEL SYDNEY', amt: 312 });
      if (mb === 1 && scale > 0.5) { const dup = txns.find(x => /CAFE/.test(x.desc)); if (dup) txns.push({ ...dup }); txns.push({ d: at(8), desc: 'ANNUAL CARD FEE', amt: 99 }); }
      txns.sort((a, b) => a.d.localeCompare(b.d));
      stmts.push({ id: uid(), cardId: id, file: `${id === cardId ? 'rewards' : 'travel'}-card-${isoDate(to).slice(0, 7)}.csv`, uploadedAt: new Date().toISOString(),
        createdAt: Date.now() - mb * 1000 + (id === cardId ? 0 : 500), from: txns[0].d, to: txns[txns.length - 1].d, txns });
    }
  };
  card(cardId, 3, 1);
  if (other) card(other, 2, 0.35);
  return stmts;
}

/* ------------------------------------------------------------------ */
/* Bill Manager: schedule, savings plans, bank statement matching      */
/* ------------------------------------------------------------------ */
const bmUi = () => (ui.bm ||= { sel: null, rise: 0, cat: 'all', aAcct: 'all', imp: null, fresh: null });
const impUi = () => (ui.page === 'bills' ? bmUi() : cmUi());     // the CSV importer serves both managers
const billMonthly = b => nodeNeed('bill', b);
const catColor = id => (state.categories.find(c => c.id === id) || UNCAT).color;
// every due date of a bill between two dates (null when the bill has no schedule)
function billDatesBetween(b, from, to) {
  const out = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const occ = occurrencesIn(b, d.getFullYear(), d.getMonth());
    if (occ === null) return null;
    out.push(...occ.filter(x => x >= from && x <= to));
  }
  return out;
}
const billNext = (b, from = todayDate()) => { const r = billDatesBetween(b, from, addDays(from, 800)); return r ? r[0] || null : null; };
// a copy whose "next due date" anchor is moved back by whole cycles, so past due dates can be listed
function billPast(b, from) {
  const a = parseYMD(b.firstDue), per = freqOf(b.frequency).perYear;
  if (!a || !per || a <= from) return b;
  const stepDays = per >= 365 ? 1 : per === 52 ? 7 : per === 26 ? 14 : per > 24 ? Math.round(365 / per) : 0;
  let na;
  if (stepDays) na = addDays(a, -Math.ceil(dayDiff(from, a) / stepDays) * stepDays);
  else if (per === 24) na = new Date(from.getFullYear(), from.getMonth() - 1, a.getDate());
  else {
    const step = Math.max(1, Math.round(12 / per)), mb = (a.getFullYear() - from.getFullYear()) * 12 + a.getMonth() - from.getMonth() + 1;
    na = new Date(a.getFullYear(), a.getMonth() - Math.ceil(mb / step) * step, a.getDate());
  }
  return { ...b, firstDue: isoDate(na) };
}
function billProjection(bills, months, rise, keyOf = b => catOf(b).id) {
  const t = todayDate(), k = 1 + (+rise || 0) / 100, out = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(t.getFullYear(), t.getMonth() + i, 1), row = { date: d, total: 0, byCat: new Map(), items: [] };
    for (const b of bills) {
      const occ = occurrencesIn(b, d.getFullYear(), d.getMonth());
      const v = (occ === null ? billMonthly(b) : occ.length * (+b.amount || 0)) * k;
      if (!v) continue;
      const c = keyOf(b);
      row.byCat.set(c, (row.byCat.get(c) || 0) + v); row.total += v; row.items.push({ b, v, n: occ ? occ.length : null });
    }
    row.items.sort((p, q) => q.v - p.v);
    out.push(row);
  }
  return out;
}
// bills due less often than monthly: what to put aside each fortnight
function billSinking() {
  const t = todayDate();
  return state.bills.map(b => {
    const p = freqOf(b.frequency).perYear;
    if (!(p > 0 && p < 12 && +b.amount > 0)) return null;
    const next = billNext(b), cycle = 365 / p, days = next ? dayDiff(t, next) : null;
    return { b, p, next, days, perFn: +b.amount * p / 26,
      saved: next ? Math.max(0, Math.min(+b.amount, +b.amount * (1 - days / cycle))) : null,
      catchUp: next ? +b.amount / Math.max(1, Math.ceil(days / FN_DAYS)) : null };
  }).filter(Boolean).sort((p, q) => (p.next || Infinity) - (q.next || Infinity));
}

/* ---- bank statements: find bill payments ---- */
function bankTxns() {
  const seen = new Map(), out = [];
  const stmts = [...(state.bankStatements || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const s of stmts) {
    const local = new Map();
    for (const t of s.txns || []) {
      const k = `${s.accountId}|${t.d}|${(+t.amt).toFixed(2)}|${t.desc}`;
      const c = (local.get(k) || 0) + 1; local.set(k, c);
      if (c <= (seen.get(k) || 0)) continue;
      seen.set(k, c);
      const date = parseYMD(t.d); if (!date) continue;
      const x = { ...t, amt: +t.amt, date, acct: s.accountId || '', stmt: s.id, merchant: cmMerchant(t.desc), key: cmKey(t.desc) };
      x.cat = cmAutoCat(x);
      out.push(x);
    }
  }
  return out.sort((a, b) => a.date - b.date);
}
const BM_STOP = new Set(['bill', 'bills', 'plan', 'the', 'and', 'for', 'home', 'fee', 'fees', 'payment', 'monthly', 'service', 'services', 'account', 'my', 'new']);
function billKeys(b) {
  const custom = String(b.matchText || '').split(',').map(s => s.trim().toLowerCase()).filter(s => s.length >= 3);
  if (custom.length) return { custom: true, list: custom };
  return { custom: false, list: String(b.name || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !BM_STOP.has(w)) };
}
const billTextMatch = (b, desc) => { const k = billKeys(b), d = desc.toLowerCase(); return k.list.length > 0 && (k.custom ? k.list.some(x => d.includes(x)) : k.list.every(x => d.includes(x))); };
// each outgoing payment goes to at most one bill: by statement text first, then by amount near a due date
function billMatch(tx) {
  const byBill = new Map(state.bills.map(b => [b.id, []])), used = new Set();
  for (const t of tx) {
    if (t.amt <= 0) continue;
    const b = state.bills.find(x => billTextMatch(x, t.desc));
    if (b) { byBill.get(b.id).push({ t, how: 'text' }); used.add(t); }
  }
  for (const b of state.bills) {
    if (byBill.get(b.id).length || !(+b.amount > 0)) continue;
    for (const t of tx) {
      if (used.has(t) || t.amt <= 0 || Math.abs(t.amt - b.amount) > Math.max(0.5, b.amount * 0.03)) continue;
      const exp = billDatesBetween(billPast(b, addDays(t.date, -40)), addDays(t.date, -4), addDays(t.date, 4));
      if (exp && exp.length) { byBill.get(b.id).push({ t, how: 'amount' }); used.add(t); }
    }
  }
  return { byBill, used };
}
const NOT_A_BILL = /loan|mortgage|repayment|credit card|card payment|transfer|payroll|salary|wages|refund|atm|cash withdrawal/i;
function billAnalysis(acct) {
  const tx = bankTxns().filter(t => acct === 'all' || (t.acct || 'none') === acct);
  if (!tx.length) return null;
  const from = tx[0].date, to = tx[tx.length - 1].date;
  const { byBill, used } = billMatch(tx);
  const accts = new Set(tx.map(t => t.acct));
  const rows = state.bills.map(b => {
    const paid = byBill.get(b.id).sort((p, q) => p.t.date - q.t.date);
    const exp = billDatesBetween(billPast(b, from), from, addDays(to, -2));
    const fromHere = paid.length || (b.autopay && accts.has(b.autopayFrom));
    const last = paid[paid.length - 1]?.t, first = paid[0]?.t, amts = paid.map(p => p.t.amt);
    // due dates before the first payment found don't count: the bill may be new
    const missed = fromHere && exp ? exp.filter(d => (!first || d >= addDays(first.date, -6)) && !paid.some(p => Math.abs(dayDiff(d, p.t.date)) <= 6)) : [];
    // amounts that swing a lot (groceries, fuel) are compared on their average, not the last payment
    const variable = amts.length >= 3 && (Math.max(...amts) - Math.min(...amts)) / median(amts) > 0.35;
    const ref = last ? (variable ? sumAmt(paid.map(p => p.t)) / amts.length : last.amt) : null;
    const change = ref != null && +b.amount ? (ref - b.amount) / b.amount * 100 : null;
    return { b, paid, exp, missed, last, first, change, how: paid[0]?.how, variable, ref,
      changed: change != null && Math.abs(change) >= (variable ? 10 : 3) && Math.abs(ref - b.amount) >= 1,
      rising: paid.length >= 3 && last.amt > first.amt * 1.05 };
  });
  const rest = tx.filter(t => !used.has(t) && t.amt > 0 && !NOT_A_BILL.test(t.desc));
  const untracked = cmRecurring(rest).filter(r => !['groceries', 'dining', 'transport', 'shopping'].includes(r.cat));
  return { tx, from, to, rows, untracked, out: tx.filter(t => t.amt > 0).reduce((s, t) => s + t.amt, 0), paidBills: [...used].reduce((s, t) => s + t.amt, 0) };
}
function bmCommitImport() {
  const U = bmUi(), imp = U.imp; if (!imp) return;
  const { txns, skipped } = cmBuild(imp);
  if (!txns.length) return toast('No transactions could be read. Check the column mapping.', 'error');
  const before = bankTxns().length;
  const doc = { id: uid(), accountId: imp.cardId || '', file: imp.file, uploadedAt: new Date().toISOString(), createdAt: Date.now(), from: txns[0].d, to: txns[txns.length - 1].d, txns };
  state.bankStatements.push(doc);
  persist(() => Store.put('bankStatements', doc));
  const added = bankTxns().length - before;
  U.imp = null; U.aAcct = doc.accountId || 'none';
  U.fresh = { id: doc.id, added, dup: txns.length - added, skipped };
  logActivity('🏦', `Imported bank statement "${imp.file}" (${txns.length} transactions)`, '#/bills');
  renderBillManager();
  $('#bmAnalysis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast(`Imported ${txns.length} transactions from ${imp.file}`);
}
function bmDeleteStatement(id) {
  const s = state.bankStatements.find(x => x.id === id); if (!s) return;
  if (!confirm(`Delete the bank statement "${s.file}" (${s.txns.length} transactions)? This can't be undone.`)) return;
  state.bankStatements = state.bankStatements.filter(x => x.id !== id);
  persist(() => Store.remove('bankStatements', id));
  if (bmUi().fresh?.id === id) bmUi().fresh = null;
  logActivity('🗑️', `Deleted bank statement "${s.file}"`, '#/bills');
  renderBillManager();
  toast('Statement deleted');
}
const BM_FREQ = { Weekly: 'weekly', Fortnightly: 'biweekly', Monthly: 'monthly', Quarterly: 'quarterly', Yearly: 'annual' };

/* ---- charts ---- */
function drawBillMonths(el, rows, keyColor = catColor, itemColor = b => catOf(b).color) {
  const cats = [...new Set(rows.flatMap(r => [...r.byCat.keys()]))];
  const data = rows.map(r => { const o = { date: r.date, total: r.total, items: r.items }; for (const c of cats) o[c] = r.byCat.get(c) || 0; return o; });
  const f = chartFrame(el, 250);
  const x = d3.scaleBand().domain(data.map(d => +d.date)).range([f.m.l, f.W - f.m.r]).padding(0.2);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.total) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  chartAxes(f, x, y, null, v => fmtD(new Date(v), { month: 'short' }));
  f.svg.append('g').selectAll('g').data(d3.stack().keys(cats)(data)).join('g').attr('fill', d => keyColor(d.key))
    .selectAll('rect').data(d => d).join('rect').attr('x', d => x(+d.data.date)).attr('width', x.bandwidth())
    .attr('y', d => y(d[1])).attr('height', d => Math.max(0, y(d[0]) - y(d[1])));
  const avg = d3.mean(data, d => d.total) || 0;
  f.svg.append('line').attr('class', 'bm-avg').attr('x1', f.m.l).attr('x2', f.W - f.m.r).attr('y1', y(avg)).attr('y2', y(avg));
  f.svg.append('text').attr('class', 'bm-avg-t').attr('x', f.W - f.m.r).attr('y', y(avg) - 5).attr('text-anchor', 'end').text(`average ${money(avg, true)}`);
  chartHover(el, f, d => x(+d.date) + x.bandwidth() / 2, data, d => `<div class="lm-tip-h">${fmtD(d.date, { month: 'long', year: 'numeric' })}</div>`
    + d.items.slice(0, 7).map(it => tipRow(itemColor(it.b), esc(it.b.name) + (it.n > 1 ? ` ×${it.n}` : ''), money(it.v))).join('')
    + (d.items.length > 7 ? `<div class="tt-sub">+ ${d.items.length - 7} more</div>` : '')
    + `<div class="lm-tip-row total"><span>Total</span><b>${money(d.total)}</b></div>`,
    mx => Math.max(0, Math.min(data.length - 1, Math.floor((mx - f.m.l) / (f.iw / data.length)))));
}
function drawBillDonut(el, items, total, sub = 'a month') {
  el.innerHTML = '';
  const S = 200, R = S / 2, svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${S} ${S}`).attr('width', S).attr('height', S);
  const g = svg.append('g').attr('transform', `translate(${R},${R})`);
  const arc = d3.arc().innerRadius(R * 0.62).outerRadius(R - 4).padAngle(0.012).cornerRadius(3);
  const v = svg.append('text').attr('class', 'cm-donut-v').attr('x', R).attr('y', R - 2).attr('text-anchor', 'middle').text(money(total, true));
  const s = svg.append('text').attr('class', 'cm-donut-s').attr('x', R).attr('y', R + 16).attr('text-anchor', 'middle').text(sub);
  g.selectAll('path').data(d3.pie().sort(null).value(d => d.total)(items)).join('path').attr('d', arc).attr('fill', d => d.data.color).attr('class', 'cm-slice')
    .on('pointerenter', (ev, d) => { v.text(money(d.data.total, true)); s.text(`${d.data.name} · ${(d.data.total / total * 100).toFixed(0)}%`); })
    .on('pointerleave', () => { v.text(money(total, true)); s.text(sub); });
}
function drawBillHistory(el, b, paid) {
  const data = paid.map(p => ({ date: p.t.date, amt: p.t.amt, desc: p.t.desc }));
  const f = chartFrame(el, 200);
  const x = d3.scaleBand().domain(data.map((d, i) => i)).range([f.m.l, f.W - f.m.r]).padding(0.3);
  const y = d3.scaleLinear().domain([0, Math.max(d3.max(data, d => d.amt) || 0, +b.amount || 0) * 1.1 || 1]).nice().range([f.H - f.m.b, f.m.t]);
  const every = Math.ceil(data.length / Math.max(2, Math.floor(f.iw / 60)));
  chartAxes(f, x, y, null, (v, i) => (i % every ? '' : fmtD(data[v].date, { day: 'numeric', month: 'short' })));
  f.svg.append('g').selectAll('rect').data(data).join('rect').attr('class', d => 'bm-pay' + (d.amt > b.amount * 1.03 ? ' up' : d.amt < b.amount * 0.97 ? ' down' : ''))
    .attr('x', (d, i) => x(i)).attr('width', x.bandwidth()).attr('y', d => y(d.amt)).attr('height', d => y(0) - y(d.amt)).attr('rx', 3);
  if (+b.amount) {
    f.svg.append('line').attr('class', 'bm-avg').attr('x1', f.m.l).attr('x2', f.W - f.m.r).attr('y1', y(b.amount)).attr('y2', y(b.amount));
    f.svg.append('text').attr('class', 'bm-avg-t').attr('x', f.W - f.m.r).attr('y', y(b.amount) - 5).attr('text-anchor', 'end').text(`recorded ${money(b.amount)}`);
  }
  chartHover(el, f, d => x(data.indexOf(d)) + x.bandwidth() / 2, data, d => `<div class="lm-tip-h">${fmtD(d.date)}</div>${tipRow('var(--accent)', 'Paid', money(d.amt))}<div class="tt-sub">${esc(d.desc)}</div>`,
    mx => Math.max(0, Math.min(data.length - 1, Math.floor((mx - f.m.l) / (f.iw / data.length)))));
}

/* ---- page ---- */
function renderBillManager() {
  const el = $('#tools'); if (!el || !state) return;
  state.bankStatements ||= [];
  const U = bmUi(), bills = state.bills, t = todayDate(), M = metrics();
  if (!bills.find(b => b.id === U.sel)) U.sel = bills[0]?.id || null;
  const monthly = bills.reduce((s, b) => s + billMonthly(b), 0);
  const { rows: monthRows } = upcomingFor(t.getFullYear(), t.getMonth());
  const billRows = monthRows.filter(r => r.kind === 'bill');
  const thisMonth = billRows.reduce((s, r) => s + r.amount, 0), stillDue = billRows.filter(r => r.date >= t).reduce((s, r) => s + r.amount, 0);
  const nexts = bills.map(b => ({ b, d: billNext(b) })).filter(x => x.d).sort((p, q) => p.d - q.d);
  const auto = bills.filter(b => b.autopay), manual = bills.length - auto.length;
  const funded = bills.reduce((s, b) => { const c = coverage('bill', b, M); return s + Math.min(c.funded, c.need); }, 0);
  const proj = billProjection(bills, 12, U.rise);
  const yearProj = proj.reduce((s, r) => s + r.total, 0);
  const peak = [...proj].sort((p, q) => q.total - p.total)[0];
  const cats = [...bills.reduce((m, b) => { const c = catOf(b), o = m.get(c.id) || { id: c.id, name: c.name, icon: c.icon, color: c.color, total: 0, n: 0 }; o.total += billMonthly(b); o.n++; return m.set(c.id, o); }, new Map()).values()].filter(c => c.total > 0).sort((p, q) => q.total - p.total);
  const sink = billSinking();
  const usedCats = [...new Set(bills.map(b => catOf(b).id))];
  const list = nexts.map(x => x.b).concat(bills.filter(b => !nexts.some(x => x.b === b))).filter(b => U.cat === 'all' || catOf(b).id === U.cat);

  el.innerHTML = `<div class="lm cm bm">
    <header class="lm-head">
      <div><h2>🧾 Bill Manager</h2>
      <p>Every bill from Master Data: what it costs per month and per year, when each one is due, how much to set aside for the big ones, and whether it's on autopay and funded by a flow. Upload a CSV from your bank account to check bills were paid, catch price rises and find recurring charges you aren't tracking yet.</p></div>
      <div class="cm-head-actions"><button type="button" class="btn primary sm" data-cm-upload>⤒ Upload bank statement</button><a class="btn ghost sm" href="#/master/bills">✎ Add or edit bills</a></div>
    </header>
    <input type="file" id="cmFile" accept=".csv,.tsv,.txt,text/csv" hidden>
    ${bills.length ? `<section class="lm-kpis">
      ${kpi('Bills per month', money(monthly), `${bills.length} bill${bills.length === 1 ? '' : 's'} · monthly equivalent`)}
      ${kpi('Bills per year', money(monthly * 12), U.rise ? `${money(yearProj, true)} over the next 12 months with +${U.rise}% prices` : `${money(yearProj, true)} due over the next 12 months`, 'warn')}
      ${kpi(`Due in ${fmtD(t, { month: 'long' })}`, money(thisMonth), `${money(stillDue, true)} still to pay · ${billRows.filter(r => r.date >= t).length} bills`)}
      ${nexts[0] ? kpi('Next bill', esc(nexts[0].b.name), `${money(nexts[0].b.amount)} · ${fmtD(nexts[0].d, { weekday: 'short', day: 'numeric', month: 'short' })} (${relDay(dayDiff(t, nexts[0].d)).toLowerCase()})`) : ''}
      ${kpi('On autopay', `${auto.length} of ${bills.length}`, manual ? `${manual} you pay yourself` : 'all automatic', manual ? 'warn' : 'good')}
      ${kpi('Funded by flows', monthly ? fmtPct(funded / monthly * 100, 0) : '—', monthly - funded > 0.5 ? `${money(monthly - funded, true)}/mo not covered` : 'fully covered', monthly - funded > 0.5 ? 'bad' : 'good')}
    </section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Next 12 months</h3>
        <label class="bm-rise">Price rise <input type="range" data-bm="rise" min="0" max="20" step="1" value="${U.rise}"><b id="bmRiseOut">+${U.rise}%</b></label></div>
        <div class="lm-chart" id="bmMonths"></div>
        <p class="form-note">${peak ? `Biggest month: <b>${fmtD(peak.date, { month: 'long' })}</b> at ${money(peak.total)}, ${money(peak.total - yearProj / 12, true)} above average.` : ''} Hover a month to see its bills.</p></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>By category</h3><small class="muted">monthly equivalent</small></div>
        <div class="cm-donut-wrap"><div class="cm-donut bm-donut" id="bmDonut"></div>
        <div class="lm-table-wrap cm-cat-table"><table class="lm-table"><thead><tr><th>Category</th><th>Per month</th><th>Per year</th><th>Share</th></tr></thead><tbody>
          ${cats.map(c => `<tr data-bm-cat="${c.id}" tabindex="0" class="${U.cat === c.id ? 'sel' : ''}" title="Show these bills"><td><span class="cm-sw" style="background:${c.color}"></span>${c.icon} ${esc(c.name)} <small>${c.n}</small></td>
            <td class="num">${money(c.total)}</td><td class="num">${money(c.total * 12, true)}</td><td class="num">${(c.total / monthly * 100).toFixed(0)}%</td></tr>`).join('')}
        </tbody></table></div></div></section>
    </div>
    ${sink.length ? `<section class="card lm-card"><div class="lm-card-h"><h3>Savings plan for bills that aren't monthly</h3><small class="muted">set aside a little every fortnight</small></div>
      <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Bill</th><th>Amount</th><th>Every</th><th>Next due</th><th>Per fortnight</th><th>Should have saved</th><th>If starting today</th></tr></thead><tbody>
        ${sink.map(s => `<tr data-bm-sel="${s.b.id}" tabindex="0"><td><span class="lm-name">${esc(s.b.icon || '🧾')} ${esc(s.b.name)}</span><small>${esc(catOf(s.b).name)}</small></td>
          <td class="num">${money(s.b.amount)}</td><td>${esc(freqLabel(s.b.frequency))}</td>
          <td>${s.next ? `${fmtD(s.next, { day: 'numeric', month: 'short', year: 'numeric' })}<small>${relDay(s.days).toLowerCase()}</small>` : '<small class="muted">set a next due date</small>'}</td>
          <td class="num"><b>${money(s.perFn)}</b></td><td class="num">${s.saved == null ? '—' : money(s.saved)}</td><td class="num ${s.catchUp > s.perFn * 1.5 ? 'txt-warn' : ''}">${s.catchUp == null ? '—' : money(s.catchUp) + '/fn'}</td></tr>`).join('')}
        <tr class="cm-total"><td colspan="4">Total to set aside</td><td class="num"><b>${money(sink.reduce((s, x) => s + x.perFn, 0))}</b></td><td class="num">${money(sink.reduce((s, x) => s + (x.saved || 0), 0))}</td><td></td></tr>
      </tbody></table></div>
      <p class="form-note">"Should have saved" is how much of the next bill you'd have put aside by now at an even pace. "If starting today" is what each fortnight needs to be if nothing is saved yet.</p></section>` : ''}
    <section class="card lm-card"><div class="lm-card-h"><h3>Bills at a glance</h3><small class="muted">Sorted by next due date. Click a bill for its details</small></div>
      <div class="chips">${[{ id: 'all', name: 'All', icon: '' }, ...usedCats.map(id => state.categories.find(c => c.id === id) || UNCAT)].map(c =>
        `<button type="button" class="chip${U.cat === c.id ? ' active' : ''}" data-bm-cat="${c.id}"${c.color ? ` style="--c:${c.color}"` : ''}>${c.icon ? c.icon + ' ' : ''}${esc(c.name)}</button>`).join('')}</div>
      <div class="lm-table-wrap"><table class="lm-table lm-glance"><thead><tr><th>Bill</th><th>Amount</th><th>Per month</th><th>Per year</th><th>Next due</th><th>Payment</th><th>Funded</th></tr></thead><tbody>
        ${list.map(b => { const n = billNext(b), c = coverage('bill', b, M), f = autoFrom(b);
          return `<tr class="${b.id === U.sel ? 'sel' : ''}" data-bm-sel="${b.id}" tabindex="0">
          <td><span class="lm-name">${esc(b.icon || '🧾')} ${esc(b.name)}</span><small><span class="cm-sw" style="background:${catOf(b).color}"></span>${esc(catOf(b).name)}</small></td>
          <td class="num">${money(b.amount)}<small>${esc(freqLabel(b.frequency))}</small></td><td class="num">${money(billMonthly(b))}</td><td class="num">${money(billMonthly(b) * 12, true)}</td>
          <td>${n ? `${fmtD(n, { weekday: 'short', day: 'numeric', month: 'short' })}<small>${relDay(dayDiff(t, n)).toLowerCase()}</small>` : '<small class="muted">no schedule</small>'}</td>
          <td>${b.autopay ? `<span class="up-pay auto">⟳ Autopay</span><small>${f ? 'from ' + esc(f.name) : 'account not set'}</small>` : '<span class="up-pay manual">✋ Manual</span>'}</td>
          <td><div class="lm-share bm-fund ${statusClass('bill', c.frac)}"><i style="width:${Math.min(100, c.frac * 100).toFixed(0)}%"></i></div><small>${c.need ? (c.frac * 100).toFixed(0) + '%' : '—'}</small></td></tr>`; }).join('')}
      </tbody></table></div></section>
    <section class="card lm-card lm-detail" id="bmDetail"><div id="bmResults"></div></section>` : `<div class="tool-empty cm-empty"><div class="tool-ico">🧾</div><h2>No bills yet</h2>
      <p>Add your bills in Master Data → <b>Bills</b> (amount, frequency, due day, category and autopay) to see their schedule and costs. You can still upload a bank statement below to find recurring charges.</p>
      <a class="btn primary" href="#/master/bills">＋ Add a bill</a></div>`}
    <section class="card lm-card cm-analysis" id="bmAnalysis">
      <div class="lm-card-h"><h3>🏦 Bank statement check</h3><small class="muted">${state.bankStatements.length ? `${state.bankStatements.length} statement${state.bankStatements.length === 1 ? '' : 's'}` : 'match bill payments from a CSV'}</small></div>
      <div class="cm-drop" id="cmDrop" data-cm-upload tabindex="0" role="button">
        <span class="cm-drop-ico">⤒</span>
        <div><b>Drop a bank account CSV here</b> or click to choose a file<small>Export transactions from the account your bills come out of. Payments are matched to bills by name (or the "statement text" set on a bill), or by amount near the due date.</small></div>
      </div>
      <div id="cmImport"></div>
      <div id="bmAnalysisBody"></div>
    </section>
  </div>`;
  if (bills.length) {
    drawBillMonths($('#bmMonths'), proj);
    if (cats.length) drawBillDonut($('#bmDonut'), cats, monthly);
    renderBmDetail();
  }
  renderCmImport();
  renderBmAnalysis();
}
function renderBmDetail() {
  const box = $('#bmResults'); if (!box) return;
  const U = bmUi(), b = state.bills.find(x => x.id === U.sel); if (!b) { box.innerHTML = ''; return; }
  const t = todayDate(), M = metrics(), c = coverage('bill', b, M), f = autoFrom(b), n = billNext(b);
  const sched = billDatesBetween(b, t, addDays(new Date(t.getFullYear() + 1, t.getMonth(), t.getDate()), -1));
  const yearly = billMonthly(b) * 12, all = state.bills.reduce((s, x) => s + billMonthly(x), 0) * 12;
  const per = freqOf(b.frequency).perYear, sink = per > 0 && per < 12 ? billSinking().find(s => s.b === b) : null;
  const A = state.bankStatements.length ? billAnalysis('all') : null, row = A?.rows.find(r => r.b === b);
  const flows = state.flows.filter(x => x.to === b.id);
  box.innerHTML = `
    <div class="bm-detail-h"><h3>${esc(b.icon || '🧾')} ${esc(b.name)} <span class="pill" style="--c:${catOf(b).color}">${catOf(b).icon} ${esc(catOf(b).name)}</span></h3>
      <button type="button" class="btn ghost sm" data-bm-edit="${b.id}">✎ Edit bill</button></div>
    <section class="lm-kpis small">
      ${kpi('Amount', money(b.amount), esc(freqLabel(b.frequency)))}
      ${kpi('Per year', money(yearly), all ? `${(yearly / all * 100).toFixed(1)}% of all bills` : '', 'warn')}
      ${kpi('Next due', n ? fmtD(n, { day: 'numeric', month: 'short', year: 'numeric' }) : '—', n ? relDay(dayDiff(t, n)) : 'add a due day or next due date')}
      ${kpi('Payment', b.autopay ? '⟳ Autopay' : '✋ Manual', b.autopay ? (f ? 'from ' + esc(f.name) : 'choose the account in Master Data') : 'remember to pay it yourself', b.autopay ? 'good' : 'warn')}
      ${kpi('Funded by flows', c.need ? fmtPct(Math.min(1, c.frac) * 100, 0) : '—', flows.length ? flows.map(x => esc(findNode(x.from)?.item.name || '?')).join(', ') : 'no flow pays this bill', c.frac >= 0.995 ? 'good' : 'bad')}
      ${row?.last ? kpi('Last paid', money(row.last.amt), `${fmtD(row.last.date)}${row.changed ? ` · ${row.variable ? 'average ' : ''}${row.change > 0 ? '+' : ''}${row.change.toFixed(0)}% vs recorded` : ''}`, row.changed ? (row.change > 0 ? 'bad' : 'good') : '') : ''}
    </section>
    <ul class="lm-insights">
      ${sink ? `<li>Due ${esc(freqLabel(b.frequency)).toLowerCase()}, so set aside <b>${money(sink.perFn)} a fortnight</b>. ${sink.next ? `By now about <b>${money(sink.saved)}</b> should be saved for the ${fmtD(sink.next, { day: 'numeric', month: 'short' })} payment.` : ''}</li>` : ''}
      <li>A <b>5% price rise</b> would add ${money(yearly * 0.05)} a year; 10% adds ${money(yearly * 0.1)}.</li>
      ${c.need && c.frac < 0.995 ? `<li class="txt-bad">${money(c.need - c.funded)}/mo of this bill isn't covered by a flow. <button type="button" class="linkish" data-bm-fund="${b.id}">Fund it</button></li>` : ''}
      ${b.autopay && !f ? `<li class="txt-warn">Autopay is on but the account it comes out of isn't recorded. <button type="button" class="linkish" data-bm-edit="${b.id}">Set it</button></li>` : ''}
      ${row?.changed ? `<li class="${row.change > 0 ? 'txt-bad' : ''}">${row.variable ? 'Payments averaged' : 'The last payment was'} <b>${money(row.ref)}</b>, ${Math.abs(row.change).toFixed(0)}% ${row.change > 0 ? 'more' : 'less'} than the ${money(b.amount)} recorded. <button type="button" class="linkish" data-bm-setamt="${b.id}:${row.ref.toFixed(2)}">Update the bill to ${money(row.ref)}</button></li>` : ''}
      ${row?.missed.length ? `<li class="txt-warn">No payment found near ${row.missed.map(d => fmtD(d, { day: 'numeric', month: 'short' })).join(', ')} in your bank statements.</li>` : ''}
      ${A && row && !row.paid.length ? `<li class="muted">No payments for this bill were found in your bank statements. If it's paid from that account, add the text that appears on the statement in <b>Statement match text</b>.</li>` : ''}
    </ul>
    <div class="lm-grid2">
      <div><h4>Due dates, next 12 months</h4>${sched === null ? '<p class="muted">This bill has no schedule. Add a due day or next due date.</p>' : `<div class="bm-dates">${sched.map(d => `<span class="bm-date${dayDiff(t, d) <= 7 ? ' soon' : ''}"><b>${fmtD(d, { day: 'numeric', month: 'short' })}</b><small>${money(b.amount)}</small></span>`).join('')}</div>
        <p class="form-note">${sched.length} payment${sched.length === 1 ? '' : 's'} · ${money(sched.length * (+b.amount || 0))} in total</p>`}</div>
      <div><h4>Payment history <small class="muted">from bank statements</small></h4>${row?.paid.length ? `<div class="lm-chart" id="bmHist"></div>` : '<p class="muted">Upload a bank statement below to see what was actually paid.</p>'}</div>
    </div>`;
  if (row?.paid.length) drawBillHistory($('#bmHist'), b, row.paid);
}
function renderBmAnalysis() {
  const box = $('#bmAnalysisBody'); if (!box) return;
  const U = bmUi();
  if (!state.bankStatements.length) { box.innerHTML = '<p class="muted cm-note">No bank statements yet. Use <b>Load demo</b> to see a sample, or try <code>samples/sample_bank_statement.csv</code>.</p>'; return; }
  const accts = [...new Set(state.bankStatements.map(s => s.accountId || 'none'))];
  if (U.aAcct !== 'all' && !accts.includes(U.aAcct)) U.aAcct = 'all';
  const A = billAnalysis(U.aAcct);
  const acctName = id => (id && id !== 'none' ? state.inflows.find(i => i.id === id)?.name || 'Removed account' : 'Not linked');
  const filters = `<div class="cm-filters"><label class="field"><span>Account</span><select data-bm-a="aAcct"><option value="all">All accounts</option>${accts.map(id => `<option value="${id}"${U.aAcct === id ? ' selected' : ''}>${esc(acctName(id))}</option>`).join('')}</select></label></div>`;
  if (!A) { box.innerHTML = filters + '<p class="muted">No transactions for this account.</p>'; return; }
  const fresh = U.fresh && state.bankStatements.find(s => s.id === U.fresh.id);
  const found = A.rows.filter(r => r.paid.length), changed = A.rows.filter(r => r.changed), missed = A.rows.filter(r => r.missed.length);
  const untrackedYear = A.untracked.reduce((s, r) => s + r.yearly, 0);
  box.innerHTML = `${filters}
    ${fresh ? `<div class="cm-fresh"><span>✅</span><div><b>${esc(fresh.file)} imported and checked.</b> ${U.fresh.added} new transaction${U.fresh.added === 1 ? '' : 's'}${U.fresh.dup ? `, ${U.fresh.dup} already imported (counted once)` : ''}${U.fresh.skipped ? `, ${U.fresh.skipped} unreadable row${U.fresh.skipped === 1 ? '' : 's'} skipped` : ''}.</div><button type="button" class="up-close" data-bm-fresh aria-label="Dismiss">✕</button></div>` : ''}
    <div class="cm-period">${fmtD(A.from)} – ${fmtD(A.to)} · ${A.tx.length} transactions</div>
    <section class="lm-kpis small">
      ${kpi('Bills found', `${found.length} of ${state.bills.length}`, `${found.reduce((s, r) => s + r.paid.length, 0)} payments`)}
      ${kpi('Paid to bills', money(A.paidBills), A.out ? `${(A.paidBills / A.out * 100).toFixed(0)}% of money out` : '')}
      ${kpi('Price changes', String(changed.length), changed.length ? 'last payment differs from the bill' : 'all match', changed.length ? 'warn' : 'good')}
      ${kpi('Possibly missed', String(missed.reduce((s, r) => s + r.missed.length, 0)), missed.length ? 'no payment near the due date' : 'none', missed.length ? 'bad' : 'good')}
      ${kpi('Untracked recurring', String(A.untracked.length), A.untracked.length ? `${money(untrackedYear, true)} a year` : 'none found', A.untracked.length ? 'warn' : 'good')}
    </section>
    <ul class="lm-insights">
      ${changed.map(r => `<li class="${r.change > 0 ? 'txt-bad' : ''}"><b>${esc(r.b.name)}</b>: ${r.variable ? `payments averaged ${money(r.ref)} over ${r.paid.length}` : `last paid ${money(r.ref)} on ${fmtD(r.last.date, { day: 'numeric', month: 'short' })}`}, ${r.change > 0 ? 'up' : 'down'} ${Math.abs(r.change).toFixed(0)}% on the ${money(r.b.amount)} recorded (${r.change > 0 ? '+' : '−'}${money(Math.abs(r.ref - r.b.amount) * freqOf(r.b.frequency).perYear, true)} a year). <button type="button" class="linkish" data-bm-setamt="${r.b.id}:${r.ref.toFixed(2)}">Update to ${money(r.ref)}</button></li>`).join('')}
      ${missed.map(r => `<li class="txt-warn"><b>${esc(r.b.name)}</b>: no payment found near ${r.missed.map(d => fmtD(d, { day: 'numeric', month: 'short' })).join(', ')}.</li>`).join('')}
      ${A.untracked.length ? `<li>${A.untracked.length} recurring charge${A.untracked.length === 1 ? " isn't" : "s aren't"} set up as bills, about <b>${money(untrackedYear, true)} a year</b>. Add them below so they're planned for.</li>` : ''}
      ${!changed.length && !missed.length && !A.untracked.length ? '<li>Everything lines up: bills were paid on time at the amounts recorded.</li>' : ''}
    </ul>
    <h4>Bill payments</h4>
    <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Bill</th><th>Matched by</th><th>Payments</th><th>Last paid</th><th>Last amount</th><th>vs recorded</th></tr></thead><tbody>
      ${A.rows.filter(r => r.paid.length || r.missed.length).map(r => `<tr data-bm-sel="${r.b.id}" tabindex="0"><td><span class="lm-name">${esc(r.b.icon || '🧾')} ${esc(r.b.name)}</span><small>${esc(freqLabel(r.b.frequency))} · ${money(r.b.amount)}</small></td>
        <td>${r.how === 'text' ? `statement text${billKeys(r.b).custom ? '' : ' (name)'}` : r.how === 'amount' ? 'amount &amp; date' : '—'}</td>
        <td>${r.paid.length} paid${r.exp ? ` · ${r.exp.length} due` : ''}${r.missed.length ? ` <span class="txt-warn">· ${r.missed.length} missing</span>` : ''}</td>
        <td>${r.last ? fmtD(r.last.date, { day: 'numeric', month: 'short', year: '2-digit' }) : '—'}</td><td class="num">${r.last ? money(r.last.amt) : '—'}</td>
        <td class="num ${r.changed ? (r.change > 0 ? 'txt-bad' : 'txt-good') : 'muted'}" title="${r.variable ? 'Average payment compared with the recorded amount' : 'Last payment compared with the recorded amount'}">${r.change == null ? '—' : (r.change > 0 ? '+' : '') + r.change.toFixed(0) + '%'}${r.variable ? ' avg' : r.rising ? ' ↗' : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No bill payments recognised yet.</td></tr>'}
    </tbody></table></div>
    <h4>Recurring charges not set up as bills</h4>
    ${A.untracked.length ? `<div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Merchant</th><th>Every</th><th>Amount</th><th>Per year</th><th>Last</th><th></th></tr></thead><tbody>
      ${A.untracked.map(r => `<tr><td><span class="lm-name">${esc(r.name)}</span><small>${r.n} charges</small></td><td>${r.cadence}</td><td class="num">${money(r.amt)}</td><td class="num"><b>${money(r.yearly)}</b></td>
        <td>${fmtD(r.last, { day: 'numeric', month: 'short' })}</td>
        <td class="bm-acts"><button type="button" class="btn primary sm" data-bm-add="${esc(r.key)}">＋ Add as bill</button>
          <select data-bm-link="${esc(r.key)}" aria-label="Link ${esc(r.name)} to an existing bill"><option value="">Link to a bill…</option>${state.bills.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted cm-note">None found. A charge shows here once the same merchant takes a similar amount at a regular interval at least twice.</p>'}
    <h4>Uploaded bank statements</h4>
    <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>File</th><th>Account</th><th>Period</th><th>Transactions</th><th>Uploaded</th><th></th></tr></thead><tbody>
      ${[...state.bankStatements].sort((a, b) => (b.to || '').localeCompare(a.to || '')).map(s => `<tr><td><span class="lm-name">📄 ${esc(s.file)}</span></td><td>${esc(acctName(s.accountId))}</td>
        <td>${fmtD(parseYMD(s.from), { day: 'numeric', month: 'short' })} – ${fmtD(parseYMD(s.to), { day: 'numeric', month: 'short', year: 'numeric' })}</td><td class="num">${s.txns.length}</td>
        <td>${s.uploadedAt ? fmtD(new Date(s.uploadedAt)) : '—'}</td><td><button type="button" class="btn ghost sm danger" data-bm-delstmt="${s.id}" aria-label="Delete statement ${esc(s.file)}">✕</button></td></tr>`).join('')}
    </tbody></table></div>`;
  ui.bmUntracked = A.untracked;
}
// wiring shared by both managers' CSV importers, plus the Bill Manager's own controls
function wireImporters() {
  const root = $('#tools'), on = () => ui.page === 'cards' || ui.page === 'bills';
  root.addEventListener('change', e => {
    if (!on()) return;
    const U = impUi(), d = e.target.dataset;
    if (d.cmMap) { U.imp.cols[d.cmMap] = +e.target.value; renderCmImport(); }
    else if (d.cmImp === 'amode') {
      const c = U.imp.cols;
      if (e.target.value === 'two') { c.amt = -1; c.debit = c.debit >= 0 ? c.debit : 0; c.credit = c.credit >= 0 ? c.credit : -1; }
      else { c.amt = c.debit >= 0 ? c.debit : 0; c.debit = c.credit = -1; }
      renderCmImport();
    } else if (d.cmImp) { U.imp[d.cmImp] = e.target.value; renderCmImport(); }
    else if (e.target.id === 'cmFile') { cmLoadFile(e.target.files[0]); e.target.value = ''; }
  });
  root.addEventListener('dragover', e => { if (!on() || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); $('#cmDrop')?.classList.add('over'); });
  root.addEventListener('dragleave', e => { if (on() && !root.contains(e.relatedTarget)) $('#cmDrop')?.classList.remove('over'); });
  root.addEventListener('drop', e => {
    if (!on() || !e.dataTransfer?.files?.length) return;
    e.preventDefault(); $('#cmDrop')?.classList.remove('over');
    cmLoadFile(e.dataTransfer.files[0]);
  });
  root.addEventListener('keydown', e => {
    if (!on() || e.key !== 'Enter') return;
    if (e.target.matches('.cm-drop, tr[tabindex]')) e.target.click();
  });
  root.addEventListener('click', e => {
    if (!on()) return;
    const b = e.target.closest('[data-cm-upload],[data-cm-commit],[data-cm-cancel]'); if (!b) return;
    if ('cmUpload' in b.dataset) $('#cmFile').click();
    else if ('cmCommit' in b.dataset) (ui.page === 'bills' ? bmCommitImport : cmCommitImport)();
    else { impUi().imp = null; renderCmImport(); }
  });

  const onB = () => ui.page === 'bills';
  let t;
  root.addEventListener('input', e => {
    if (!onB() || e.target.dataset.bm !== 'rise') return;
    bmUi().rise = +e.target.value || 0; $('#bmRiseOut').textContent = `+${bmUi().rise}%`;
    clearTimeout(t); t = setTimeout(() => { const top = root.scrollTop; renderBillManager(); root.scrollTop = top; }, 160);
  });
  root.addEventListener('change', e => {
    if (!onB()) return;
    const U = bmUi(), d = e.target.dataset;
    if (d.bmA) { U[d.bmA] = e.target.value; U.fresh = null; renderBmAnalysis(); }
    else if (d.bmLink && e.target.value) {
      const b = state.bills.find(x => x.id === e.target.value); if (!b) return;
      const r = (ui.bmUntracked || []).find(x => x.key === d.bmLink);
      const keys = billKeys(b).custom ? billKeys(b).list : [];
      b.matchText = [...new Set([...keys, d.bmLink])].join(', ');
      persist(() => Store.put('bills', b));
      logActivity('🔗', `Linked "${r?.name || d.bmLink}" payments to bill "${b.name}"`, '#/bills');
      toast(`Payments from ${r?.name || d.bmLink} now count as ${b.name}`);
      const top = root.scrollTop; renderBillManager(); root.scrollTop = top;
    }
  });
  root.addEventListener('click', e => {
    if (!onB()) return;
    const U = bmUi(), b = e.target.closest('[data-bm-sel],[data-bm-cat],[data-bm-edit],[data-bm-fund],[data-bm-setamt],[data-bm-add],[data-bm-delstmt],[data-bm-fresh]');
    if (!b || (b.tagName === 'SELECT')) return;
    const d = b.dataset;
    if (d.bmSel) {
      U.sel = d.bmSel;
      $$('[data-bm-sel]').forEach(x => x.classList.toggle('sel', x.dataset.bmSel === U.sel));
      renderBmDetail();
      $('#bmDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (d.bmCat) { U.cat = U.cat === d.bmCat && d.bmCat !== 'all' ? 'all' : d.bmCat; const top = root.scrollTop; renderBillManager(); root.scrollTop = top; }
    else if (d.bmEdit) openEditorFor(d.bmEdit);
    else if (d.bmFund) { const x = state.bills.find(y => y.id === d.bmFund); startFlow(autoFrom(x)?.id || state.inflows[0]?.id, d.bmFund); }
    else if (d.bmSetamt) {
      const [id, v] = d.bmSetamt.split(':'), x = state.bills.find(y => y.id === id); if (!x) return;
      const old = x.amount; x.amount = Math.round(+v * 100) / 100;
      persist(() => Store.put('bills', x));
      logActivity('✏️', `Updated bill "${x.name}" from ${money(old)} to ${money(x.amount)} (from bank statement)`, '#/bills');
      toast(`${x.name} updated to ${money(x.amount)}`);
      renderAll();
    } else if (d.bmAdd) {
      const r = (ui.bmUntracked || []).find(x => x.key === d.bmAdd); if (!r) return;
      const sub = state.categories.find(c => /subscri/i.test(c.name)), util = state.categories.find(c => /utilit/i.test(c.name));
      const fromAcct = U.aAcct !== 'all' && U.aAcct !== 'none' ? U.aAcct : '';
      ui.billDraft = { _draft: true, name: r.name, amount: Math.round(r.amt * 100) / 100, frequency: BM_FREQ[r.cadence] || 'monthly',
        dueDay: r.last.getDate(), categoryId: (r.cat === 'subs' ? sub : r.cat === 'bills' ? util : null)?.id ?? state.categories[0]?.id ?? '',
        icon: CM_CAT[r.cat]?.icon || '🧾', matchText: r.key, autopay: !!fromAcct, autopayFrom: fromAcct };
      goMaster('bills');
    } else if (d.bmDelstmt) bmDeleteStatement(d.bmDelstmt);
    else if ('bmFresh' in d) { U.fresh = null; renderBmAnalysis(); }
  });
}

/* ------------------------------------------------------------------ */
/* Notifications: dated activity log + live reminders                  */
/* ------------------------------------------------------------------ */
const ACT_MAX = 300;
function logActivity(icon, text, link = '') {
  if (!state) return;
  const doc = { id: uid(), at: new Date().toISOString(), icon, text: String(text).slice(0, 240), link };
  state.activity ||= [];
  state.activity.push(doc);
  persist(() => Store.put('activity', doc));
  if (state.activity.length > ACT_MAX) {
    const old = state.activity.splice(0, state.activity.length - ACT_MAX).map(x => x.id);
    persist(() => Store.remove('activity', old));
  }
  renderBell();
}
// things that need attention right now (worked out live, not stored)
function reminders() {
  if (!state) return [];
  const t = todayDate(), out = [];
  const rows = [...upcomingFor(t.getFullYear(), t.getMonth()).rows, ...upcomingFor(t.getFullYear(), t.getMonth() + 1).rows];
  const label = r => r.kind === 'card' ? 'Card repayment' : r.kind === 'loan' ? 'Loan repayment' : 'Bill';
  let bank = null;
  // a manual bill that already shows up on an uploaded bank statement doesn't need a reminder
  const paidOnStatement = (it, d) => (bank ||= bankTxns().filter(x => x.amt > 0)).some(x => Math.abs(dayDiff(d, x.date)) <= 6 && billTextMatch(it, x.desc));
  for (const r of rows) {
    const n = dayDiff(t, r.date);
    if (n < -7 || n > 3) continue;
    const it = r.item, f = autoFrom(it);
    if (!it.autopay && r.kind === 'bill' && state.bankStatements?.length && paidOnStatement(it, r.date)) continue;
    if (!it.autopay && n < 0) out.push({ level: 'bad', icon: '⏰', date: r.date, text: `${label(r)} <b>${esc(it.name)}</b> (${money(r.amount)}) was due ${relDay(n).toLowerCase()}. Check it's been paid.`, link: '#/' });
    else if (!it.autopay && n >= 0) out.push({ level: n <= 1 ? 'bad' : 'warn', icon: '✋', date: r.date, text: `Pay <b>${esc(it.name)}</b> ${money(r.amount)} ${relDay(n).toLowerCase()}.`, link: '#/' });
    else if (it.autopay && n >= 0 && n <= 2) out.push({ level: 'info', icon: '⟳', date: r.date, text: `Autopay: <b>${esc(it.name)}</b> ${money(r.amount)} ${relDay(n).toLowerCase()}${f ? ` from ${esc(f.name)}` : ''}.`, link: '#/' });
  }
  const f = cashFigures();
  if (f.cash < f.stillDue) out.unshift({ level: 'bad', icon: '⚠️', date: t, text: `Cash in Hand is ${money(f.stillDue - f.cash, true)} short of the payments still due this month.`, link: '#/' });
  for (const k of state.cards) {
    const u = +k.creditLimit ? (+k.balance || 0) / k.creditLimit * 100 : 0;
    if (u >= 50) out.push({ level: 'warn', icon: '💳', date: t, text: `<b>${esc(k.name)}</b> is at ${u.toFixed(0)}% of its limit.`, link: '#/cards' });
  }
  for (const b of insPolicies()) {
    const r = insRenewal(b), n = r ? dayDiff(t, r) : null;
    if (n != null && n >= 0 && n <= 30) out.push({ level: n <= 7 ? 'warn' : 'info', icon: '🛡️', date: r, text: `<b>${esc(b.name)}</b> renews ${relDay(n).toLowerCase()}. Compare quotes before it does.`, link: '#/insurance' });
  }
  for (const m of superMembers(superAccts())) {
    if (m.conc > m.ccAvail) out.push({ level: 'warn', icon: '🦘', date: t, text: `<b>${esc(m.name)}</b>: concessional contributions of ${money(m.conc, true)} are over the ${money(m.ccAvail, true)} available this financial year.`, link: '#/super' });
    if (m.nonc > m.ncAvail) out.push({ level: 'warn', icon: '🦘', date: t, text: `<b>${esc(m.name)}</b>: after-tax super contributions of ${money(m.nonc, true)} are over the cap.`, link: '#/super' });
  }
  for (const s of superAccts()) if (s.perfTest === 'fail') out.push({ level: 'warn', icon: '🦘', date: t, text: `<b>${esc(s.name)}</b> failed APRA's performance test. Compare funds on YourSuper.`, link: '#/super' });
  for (const x of [...state.loans, ...state.cards, ...state.bills]) if (x.autopay && !x.autopayFrom) {
    out.push({ level: 'info', icon: '🏦', date: t, text: `<b>${esc(x.name)}</b> is on autopay but the account it comes out of isn't set.`, link: '#/master/' + (state.bills.includes(x) ? 'bills' : state.cards.includes(x) ? 'cards' : 'loans') });
  }
  return out.sort((p, q) => ({ bad: 0, warn: 1, info: 2 }[p.level] - { bad: 0, warn: 1, info: 2 }[q.level]) || p.date - q.date);
}
const notifSeen = () => state?.settings?.notifSeen || '';
function renderBell() {
  const b = $('#btnBell'); if (!b) return;
  $('#btnLock').hidden = !state;
  if (!state) { b.hidden = true; return; }
  b.hidden = false;
  const unread = (state.activity || []).filter(a => a.at > notifSeen()).length;
  const urgent = reminders().filter(r => r.level === 'bad').length;
  const n = unread + urgent;
  b.querySelector('.bell-n').textContent = n > 99 ? '99+' : n;
  b.querySelector('.bell-n').hidden = !n;
  b.classList.toggle('urgent', urgent > 0);
  b.title = `${urgent ? `${urgent} need attention · ` : ''}${unread} new activit${unread === 1 ? 'y' : 'ies'}`;
  if (!$('#notifPanel').hidden) renderNotifPanel();
}
function renderNotifPanel() {
  const p = $('#notifPanel'), seen = notifSeen();
  const rem = reminders(), acts = [...(state.activity || [])].reverse();
  const dayKey = a => a.at.slice(0, 10), today = isoDate(todayDate()), yest = isoDate(addDays(todayDate(), -1));
  const dayLabel = k => (k === today ? 'Today' : k === yest ? 'Yesterday' : fmtD(parseYMD(k), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const groups = [];
  for (const a of acts) { const k = isoDate(new Date(a.at)); if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, items: [] }); groups[groups.length - 1].items.push(a); }
  p.innerHTML = `<div class="np-head"><b>Notifications</b>
      <button type="button" class="linkish" data-np="read">Mark all read</button><button type="button" class="up-close" data-np="close" aria-label="Close">✕</button></div>
    <div class="np-body">
      ${rem.length ? `<div class="np-sec">Reminders <span>${rem.length}</span></div>${rem.map(r => `<a class="np-item ${r.level}" href="${r.link}" data-np="go">
        <span class="np-ico">${r.icon}</span><span class="np-txt">${r.text}<small>${fmtD(r.date, { weekday: 'short', day: 'numeric', month: 'short' })}</small></span></a>`).join('')}` : ''}
      <div class="np-sec">Activity <span>${acts.length}</span></div>
      ${groups.map(g => `<div class="np-day">${dayLabel(g.k)}</div>${g.items.map(a => `<${a.link ? `a href="${esc(a.link)}"` : 'div'} class="np-item${a.at > seen ? ' unread' : ''}" data-np="go">
        <span class="np-ico">${esc(a.icon || '•')}</span><span class="np-txt">${esc(a.text)}<small>${new Date(a.at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></span></${a.link ? 'a' : 'div'}>`).join('')}`).join('')
        || '<p class="muted np-empty">Nothing yet. Adding, editing or deleting records, imports and other changes are listed here with their date.</p>'}
    </div>
    ${acts.length ? '<div class="np-foot"><button type="button" class="linkish" data-np="clear">Clear activity log</button></div>' : ''}`;
}
function setNotifOpen(open) {
  const p = $('#notifPanel');
  p.hidden = !open;
  $('#btnBell').setAttribute('aria-expanded', open);
  if (open) renderNotifPanel();
  else if (state && (state.activity || []).some(a => a.at > notifSeen())) markNotifRead();
}
function markNotifRead() {
  const last = (state.activity || []).reduce((m, a) => (a.at > m ? a.at : m), '');
  if (!last || last <= notifSeen()) return;
  state.settings.notifSeen = last;
  persist(() => Store.saveSettings(state.settings));
  renderBell();
}
function wireNotifications() {
  $('#btnBell').addEventListener('click', e => { e.stopPropagation(); setNotifOpen($('#notifPanel').hidden); });
  $('#notifPanel').addEventListener('click', e => {
    e.stopPropagation();
    const a = e.target.closest('[data-np]'); if (!a) return;
    const k = a.dataset.np;
    if (k === 'close') setNotifOpen(false);
    else if (k === 'read') { markNotifRead(); renderNotifPanel(); }
    else if (k === 'clear') {
      if (!confirm('Clear the whole activity log? This can\'t be undone.')) return;
      const ids = state.activity.map(x => x.id); state.activity = [];
      persist(() => Store.remove('activity', ids));
      renderBell(); renderNotifPanel();
    } else if (k === 'go' && a.tagName === 'A') setNotifOpen(false);
  });
  document.addEventListener('click', () => { if (!$('#notifPanel').hidden) setNotifOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#notifPanel').hidden) setNotifOpen(false); });
}

// sample bank account statement for the demo: three months of bill payments and everyday spending
function demoBankStatement(s, acctId, payAcct) {
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const t = todayDate(), from = new Date(t.getFullYear(), t.getMonth() - 3, 1), to = addDays(t, -1);
  const txns = [], push = (d, desc, amt) => txns.push({ d: isoDate(d), desc, amt: Math.round(amt * 100) / 100 });
  const text = { 'Electricity': 'BRIGHTPOWER ENERGY DIRECT DEBIT', 'Water & Sewer': 'CITYWATER BPAY', 'Home Internet': 'NETLINK BROADBAND', 'Mobile Plan': 'TELCO ONE MOBILE',
    'Streaming Bundle': 'STREAMFLIX BUNDLE', 'Music Streaming': 'TUNEBOX MUSIC', 'Gym Membership': 'PULSE FITNESS DD', 'Daycare': 'LITTLE STARS CHILDCARE',
    'Groceries': 'FRESHMART SUPERMARKET', 'Fuel': 'CITY FUEL', 'Car Insurance': 'SAFEDRIVE INSURANCE', 'Home Insurance': 'HOMESAFE INSURANCE', 'Property Tax': 'COUNCIL RATES',
    'Health Insurance': 'HARBOUR HEALTH PREMIUM', 'Life Insurance': 'EVERGUARD LIFE DD' };
  const keys = { 'Electricity': 'brightpower', 'Water & Sewer': 'citywater', 'Home Internet': 'netlink', 'Mobile Plan': 'telco one', 'Streaming Bundle': 'streamflix bundle',
    'Music Streaming': 'tunebox', 'Gym Membership': 'pulse fitness', 'Daycare': 'little stars', 'Groceries': 'freshmart', 'Fuel': 'city fuel', 'Car Insurance': 'safedrive', 'Home Insurance': 'homesafe', 'Property Tax': 'council rates', 'Health Insurance': 'harbour health', 'Life Insurance': 'everguard' };
  let gymSkipped = false, n = 0;
  for (const b of s.bills) {
    if (keys[b.name]) b.matchText = keys[b.name];
    if (!text[b.name]) continue;
    let dates = billDatesBetween(billPast(b, from), from, to) || [];
    // everyday bills with no schedule (groceries, fuel) still show up as regular card-less spending
    if (!dates.length && freqOf(b.frequency).perYear === 52) for (let d = addDays(from, 5); d <= to; d = addDays(d, 7)) dates.push(d);
    dates.forEach((d, i) => {
      if (b.name === 'Gym Membership' && !gymSkipped && i === 1) { gymSkipped = true; return; }
      let amt = +b.amount;
      if (b.name === 'Electricity') amt = [128.4, 141.9, 156.2, 158.75][i] || 158.75;
      else if (b.name === 'Home Internet') amt = i >= dates.length - 1 ? 79.99 : 75;
      else if (b.name === 'Groceries' || b.name === 'Fuel') amt = amt * (0.75 + rnd() * 0.5);
      push(addDays(d, Math.floor(rnd() * 2)), text[b.name], amt); n++;
    });
  }
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    if (d.getDate() === 9) push(d, 'CLOUDBOX STORAGE SUBSCRIPTION', 9.99);
    if (d.getDate() === 21) push(d, 'PAWSURE PET INSURANCE', 38.5);
    if (d.getDate() === 1) push(d, 'NORTHSTAR BANK HOME LOAN REPAYMENT', 2150);
    if (rnd() < 0.18) push(d, pick2(rnd, ['CORNER CAFE', 'CITY PHARMACY', 'BOOKNOOK STORE', 'HARDWARE HUB']), 8 + rnd() * 60);
    if (dayDiff(from, d) % 14 === 3) push(d, 'PAYROLL DAY JOB SALARY', -3200);
  }
  txns.sort((a, b) => a.d.localeCompare(b.d));
  return { id: uid(), accountId: acctId, file: `main-checking-${isoDate(to).slice(0, 7)}.csv`, uploadedAt: new Date().toISOString(), createdAt: Date.now(), from: txns[0].d, to: txns[txns.length - 1].d, txns };
}
const pick2 = (rnd, a) => a[Math.floor(rnd() * a.length)];

/* ------------------------------------------------------------------ */
/* Insurance Manager: policies are bills in an insurance category      */
/* ------------------------------------------------------------------ */
const INS_TYPES = [
  ['home', 'Home (building)', '🏠', '#60a5fa'], ['contents', 'Contents', '🛋️', '#38bdf8'], ['landlord', 'Landlord', '🏘️', '#22d3ee'],
  ['car', 'Car', '🚗', '#fb923c'], ['health', 'Health', '🩺', '#2dd4bf'], ['life', 'Life', '🕊️', '#a78bfa'],
  ['tpd', 'TPD', '🧑‍🦽', '#c084fc'], ['income', 'Income protection', '💼', '#f472b6'], ['trauma', 'Trauma', '❤️‍🩹', '#f87171'],
  ['pet', 'Pet', '🐾', '#a3e635'], ['travel', 'Travel', '✈️', '#facc15'], ['other', 'Other', '🛡️', '#94a3b8'],
].map(([id, name, icon, color]) => ({ id, name, icon, color }));
const INS = Object.fromEntries(INS_TYPES.map(t => [t.id, t]));
const isInsCat = id => /insur/i.test(state.categories.find(c => c.id === id)?.name || '');
const insPolicies = () => state.bills.filter(b => b.insType || isInsCat(b.categoryId));
// a policy's type: what was chosen, else a guess from its name
function insTypeOf(b) {
  if (INS[b.insType]) return INS[b.insType];
  const n = String(b.name || '').toLowerCase();
  const g = /content/.test(n) ? 'contents' : /landlord|rental/.test(n) ? 'landlord' : /home|house|building/.test(n) ? 'home'
    : /car|auto|vehicle|motor/.test(n) ? 'car' : /health|hospital|extras/.test(n) ? 'health' : /\blife\b/.test(n) ? 'life'
    : /tpd|disab/.test(n) ? 'tpd' : /income/.test(n) ? 'income' : /trauma/.test(n) ? 'trauma' : /pet|dog|cat\b/.test(n) ? 'pet' : /travel/.test(n) ? 'travel' : 'other';
  return INS[g];
}
const insYearly = b => billMonthly(b) * 12;
// the next renewal date: the one recorded (rolled forward a year at a time), else the next payment of a yearly policy
function insRenewal(b) {
  const t = todayDate();
  let r = parseYMD(b.renewal);
  if (r) { while (r < t) r = new Date(r.getFullYear() + 1, r.getMonth(), r.getDate()); return r; }
  return freqOf(b.frequency).perYear === 1 ? billNext(b) : null;
}
const imUi = () => (ui.im ||= { sel: null, type: 'all', loading: 8 });

function renderInsuranceManager() {
  const el = $('#tools'); if (!el || !state) return;
  const U = imUi(), pols = insPolicies(), t = todayDate(), M = metrics();
  const insCat = state.categories.find(c => /insur/i.test(c.name));
  const head = `<header class="lm-head">
      <div><h2>🛡️ Insurance Manager</h2>
      <p>Every insurance policy in one place: what you pay per year, how much you're covered for, when each policy renews and whether it's funded. Policies are bills in an Insurance category, so they also appear in the Bill Manager, the money maps and upcoming payments.</p></div>
      <div class="cm-head-actions"><button type="button" class="btn primary sm" data-im-add>＋ Add a policy</button><a class="btn ghost sm" href="#/bills">🧾 Bill Manager</a></div>
    </header>`;
  if (!pols.length) {
    el.innerHTML = `<div class="lm cm bm im">${head}<div class="tool-empty cm-empty"><div class="tool-ico">🛡️</div><h2>No insurance policies yet</h2>
      <p>Add a bill in the <b>${esc(insCat?.name || 'Insurance')}</b> category (Master Data → Bills). Its form then asks for the policy type, insurer, cover amount, excess and renewal date.</p>
      <button type="button" class="btn primary" data-im-add>＋ Add a policy</button></div></div>`;
    return;
  }
  const yearly = pols.reduce((s, b) => s + insYearly(b), 0);
  const cover = pols.reduce((s, b) => s + (+b.cover || 0), 0);
  const renewals = pols.map(b => ({ b, d: insRenewal(b) })).filter(x => x.d).sort((p, q) => p.d - q.d);
  const nexts = pols.map(b => ({ b, d: billNext(b) })).filter(x => x.d).sort((p, q) => p.d - q.d);
  const funded = pols.reduce((s, b) => { const c = coverage('bill', b, M); return s + Math.min(c.funded, c.need); }, 0);
  const auto = pols.filter(b => b.autopay).length;
  const types = [...pols.reduce((m, b) => { const ty = insTypeOf(b), o = m.get(ty.id) || { ...ty, total: 0, n: 0, cover: 0 }; o.total += insYearly(b); o.n++; o.cover += +b.cover || 0; return m.set(ty.id, o); }, new Map()).values()].sort((p, q) => q.total - p.total);
  const proj = billProjection(pols, 12, 0, b => insTypeOf(b).id);
  const peak = [...proj].sort((p, q) => q.total - p.total)[0];
  // paying more often than yearly usually costs extra: what yearly payment could save
  const often = pols.filter(b => freqOf(b.frequency).perYear > 1 && +b.amount > 0).map(b => ({ b, y: insYearly(b), save: insYearly(b) * (1 - 1 / (1 + U.loading / 100)) }));
  const income = state.inflows.filter(i => typeRec('inflow', i.type).id === 'salary').reduce((s, i) => s + nodeNeed('inflow', i) * 12, 0);
  const have = new Set(pols.map(b => insTypeOf(b).id));
  const life = pols.filter(b => insTypeOf(b).id === 'life').reduce((s, b) => s + (+b.cover || 0), 0);
  const list = [...pols].filter(b => U.type === 'all' || insTypeOf(b).id === U.type)
    .sort((p, q) => (insRenewal(p) || billNext(p) || Infinity) - (insRenewal(q) || billNext(q) || Infinity));
  const daysTo = d => dayDiff(t, d);
  if (!pols.find(b => b.id === U.sel)) U.sel = (list[0] || pols[0])?.id || null;

  el.innerHTML = `<div class="lm cm bm im">${head}
    <section class="lm-kpis">
      ${kpi('Premiums per year', money(yearly), `${pols.length} polic${pols.length === 1 ? 'y' : 'ies'} · ${money(yearly / 12)} a month`, 'warn')}
      ${kpi('Total cover', cover ? money(cover, true) : '—', cover ? `sum insured across ${pols.filter(b => +b.cover > 0).length} policies` : 'add cover amounts to policies')}
      ${renewals[0] ? kpi('Next renewal', esc(renewals[0].b.name), `${fmtD(renewals[0].d, { day: 'numeric', month: 'short', year: 'numeric' })} · ${relDay(daysTo(renewals[0].d)).toLowerCase()}`, daysTo(renewals[0].d) <= 30 ? 'warn' : '') : kpi('Next renewal', '—', 'add renewal dates to policies')}
      ${nexts[0] ? kpi('Next premium', money(nexts[0].b.amount), `${esc(nexts[0].b.name)} · ${fmtD(nexts[0].d, { weekday: 'short', day: 'numeric', month: 'short' })}`) : ''}
      ${kpi('On autopay', `${auto} of ${pols.length}`, pols.length - auto ? `${pols.length - auto} you pay yourself` : 'all automatic', pols.length - auto ? 'warn' : 'good')}
      ${kpi('Funded by flows', fmtPct(yearly ? funded * 12 / yearly * 100 : 0, 0), yearly / 12 - funded > 0.5 ? `${money(yearly / 12 - funded, true)}/mo not covered` : 'fully covered', yearly / 12 - funded > 0.5 ? 'bad' : 'good')}
    </section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Premiums, next 12 months</h3><small class="muted">by policy type</small></div>
        <div class="lm-chart" id="imMonths"></div>
        <p class="form-note">${peak ? `Biggest month: <b>${fmtD(peak.date, { month: 'long' })}</b> at ${money(peak.total)}.` : ''} Hover a month to see which premiums fall in it.</p></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>By type</h3><small class="muted">per year</small></div>
        <div class="cm-donut-wrap"><div class="cm-donut bm-donut" id="imDonut"></div>
        <div class="lm-table-wrap cm-cat-table"><table class="lm-table"><thead><tr><th>Type</th><th>Per year</th><th>Cover</th><th>Share</th></tr></thead><tbody>
          ${types.map(c => `<tr data-im-type="${c.id}" tabindex="0" class="${U.type === c.id ? 'sel' : ''}" title="Show these policies"><td><span class="cm-sw" style="background:${c.color}"></span>${c.icon} ${esc(c.name)} <small>${c.n}</small></td>
            <td class="num">${money(c.total)}</td><td class="num">${c.cover ? money(c.cover, true) : '—'}</td><td class="num">${(c.total / yearly * 100).toFixed(0)}%</td></tr>`).join('')}
        </tbody></table></div></div></section>
    </div>
    <section class="card lm-card"><div class="lm-card-h"><h3>Policies</h3><small class="muted">Sorted by renewal. Click a policy for its details</small></div>
      <div class="chips">${[{ id: 'all', name: 'All', icon: '' }, ...types].map(c =>
        `<button type="button" class="chip${U.type === c.id ? ' active' : ''}" data-im-type="${c.id}"${c.color ? ` style="--c:${c.color}"` : ''}>${c.icon ? c.icon + ' ' : ''}${esc(c.name)}</button>`).join('')}</div>
      <div class="lm-table-wrap"><table class="lm-table lm-glance"><thead><tr><th>Policy</th><th>Cover</th><th>Excess</th><th>Premium</th><th>Per year</th><th>Renews</th><th>Payment</th><th>Funded</th></tr></thead><tbody>
        ${list.map(b => { const ty = insTypeOf(b), r = insRenewal(b), c = coverage('bill', b, M), f = autoFrom(b);
          return `<tr class="${b.id === U.sel ? 'sel' : ''}" data-im-sel="${b.id}" tabindex="0">
          <td><span class="lm-name">${ty.icon} ${esc(b.name)}</span><small>${esc(ty.name)}${b.insurer ? ' · ' + esc(b.insurer) : ''}${b.accountNumber ? ' · ' + esc(maskAcct(b.accountNumber)) : ''}</small></td>
          <td class="num">${+b.cover ? money(b.cover, true) : '<small class="muted">—</small>'}</td><td class="num">${b.excess != null && b.excess !== '' ? money(b.excess) : '<small class="muted">—</small>'}</td>
          <td class="num">${money(b.amount)}<small>${esc(freqLabel(b.frequency))}</small></td><td class="num">${money(insYearly(b))}</td>
          <td>${r ? `${fmtD(r, { day: 'numeric', month: 'short', year: 'numeric' })}<small class="${daysTo(r) <= 30 ? 'txt-warn' : ''}">${relDay(daysTo(r)).toLowerCase()}</small>` : '<small class="muted">not set</small>'}</td>
          <td>${b.autopay ? `<span class="up-pay auto">⟳ Autopay</span><small>${f ? 'from ' + esc(f.name) : 'account not set'}</small>` : '<span class="up-pay manual">✋ Manual</span>'}</td>
          <td><div class="lm-share bm-fund ${statusClass('bill', c.frac)}"><i style="width:${Math.min(100, c.frac * 100).toFixed(0)}%"></i></div><small>${c.need ? (c.frac * 100).toFixed(0) + '%' : '—'}</small></td></tr>`; }).join('')}
      </tbody></table></div></section>
    <section class="card lm-card lm-detail" id="imDetail"><div id="imResults"></div></section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Paying yearly instead</h3>
        <label class="bm-rise">Extra for paying in instalments <input type="range" data-im="loading" min="0" max="20" step="1" value="${U.loading}"><b id="imLoadOut">${U.loading}%</b></label></div>
        ${often.length ? `<div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Policy</th><th>Paid</th><th>Per year</th><th>Could save</th></tr></thead><tbody>
          ${often.map(o => `<tr data-im-sel="${o.b.id}" tabindex="0"><td><span class="lm-name">${insTypeOf(o.b).icon} ${esc(o.b.name)}</span></td><td>${esc(freqLabel(o.b.frequency))}</td><td class="num">${money(o.y)}</td><td class="num txt-good">${money(o.save)}</td></tr>`).join('')}
          <tr class="cm-total"><td colspan="3">Total a year</td><td class="num txt-good">${money(often.reduce((s, o) => s + o.save, 0))}</td></tr>
        </tbody></table></div>
        <p class="form-note">Many insurers charge more when you pay monthly or quarterly. Set the slider to the difference your insurer quotes; the saving is what the same cover would cost paid once a year.</p>`
        : '<p class="muted">All your policies are already paid yearly.</p>'}</section>
      <section class="card lm-card"><div class="lm-card-h"><h3>Cover check</h3><small class="muted">common types of cover</small></div>
        <div class="im-check">${['home', 'contents', 'car', 'health', 'life', 'tpd', 'income', 'pet', 'travel', 'landlord'].map(id => `<span class="im-chk${have.has(id) ? ' on' : ''}">${have.has(id) ? '✓' : '·'} ${INS[id].icon} ${INS[id].name}</span>`).join('')}</div>
        <ul class="lm-insights">
          ${life && income ? `<li>Life cover of <b>${money(life, true)}</b> is <b>${(life / income).toFixed(1)}×</b> your yearly salary income (${money(income, true)}).</li>` : ''}
          ${!have.has('income') && income ? `<li>No income protection recorded. If you can't work, your salary of ${money(income / 12, true)} a month stops. Check whether your super fund includes any.</li>` : ''}
          ${!have.has('contents') && have.has('home') ? '<li>Home (building) cover usually excludes your belongings. Contents cover is a separate policy unless it\'s combined.</li>' : ''}
          <li class="muted">Some cover (life, TPD, income protection) is often held inside super. Add those policies here with the super fund as the autopay account so they show up.</li>
        </ul></section>
    </div>
  </div>`;
  drawBillMonths($('#imMonths'), proj, id => INS[id]?.color || '#94a3b8', b => insTypeOf(b).color);
  drawBillDonut($('#imDonut'), types, yearly, 'a year');
  renderImDetail();
}
function renderImDetail() {
  const box = $('#imResults'); if (!box) return;
  const U = imUi(), b = insPolicies().find(x => x.id === U.sel); if (!b) { box.innerHTML = ''; return; }
  const t = todayDate(), ty = insTypeOf(b), y = insYearly(b), r = insRenewal(b), n = billNext(b), f = autoFrom(b), c = coverage('bill', b, metrics());
  const A = state.bankStatements?.length ? billAnalysis('all') : null, row = A?.rows.find(x => x.b === b);
  const per = freqOf(b.frequency).perYear;
  box.innerHTML = `
    <div class="bm-detail-h"><h3>${ty.icon} ${esc(b.name)} <span class="pill" style="--c:${ty.color}">${esc(ty.name)}</span>${b.insurer ? `<small class="muted">${esc(b.insurer)}</small>` : ''}</h3>
      <button type="button" class="btn ghost sm" data-im-edit="${b.id}">✎ Edit policy</button></div>
    <section class="lm-kpis small">
      ${kpi('Premium', money(b.amount), esc(freqLabel(b.frequency)))}
      ${kpi('Per year', money(y), '', 'warn')}
      ${kpi('Cover', +b.cover ? money(b.cover) : '—', +b.cover ? `${money(y / b.cover * 1000)} per $1,000 of cover a year` : 'add the sum insured')}
      ${kpi('Excess', b.excess != null && b.excess !== '' ? money(b.excess) : '—', 'what you pay per claim')}
      ${kpi('Renews', r ? fmtD(r, { day: 'numeric', month: 'short', year: 'numeric' }) : '—', r ? relDay(dayDiff(t, r)) : 'add the renewal date', r && dayDiff(t, r) <= 30 ? 'warn' : '')}
      ${kpi('Payment', b.autopay ? '⟳ Autopay' : '✋ Manual', `${b.autopay ? (f ? 'from ' + esc(f.name) : 'account not set') : 'you pay it'}${n ? ' · next ' + fmtD(n, { day: 'numeric', month: 'short' }) : ''}`, c.frac >= 0.995 ? 'good' : 'bad')}
    </section>
    <ul class="lm-insights">
      ${r && dayDiff(t, r) <= 45 ? `<li class="txt-warn">Renews ${relDay(dayDiff(t, r)).toLowerCase()}. Get a couple of comparison quotes before ${fmtD(r, { day: 'numeric', month: 'short' })}, and check the renewal notice for a price change.</li>` : ''}
      ${row?.changed ? `<li class="${row.change > 0 ? 'txt-bad' : ''}">Your bank statement shows <b>${money(row.ref)}</b> paid, ${Math.abs(row.change).toFixed(0)}% ${row.change > 0 ? 'more' : 'less'} than the ${money(b.amount)} recorded. <button type="button" class="linkish" data-bm-setamt="${b.id}:${row.ref.toFixed(2)}">Update to ${money(row.ref)}</button></li>` : ''}
      ${per > 1 ? `<li>Paid ${esc(freqLabel(b.frequency))}. If your insurer adds ${imUi().loading}% for instalments, paying yearly would save about <b>${money(y * (1 - 1 / (1 + imUi().loading / 100)))}</b> a year.</li>` : ''}
      <li>A renewal increase of 10% adds ${money(y * 0.1)} a year; 20% adds ${money(y * 0.2)}.</li>
      ${+b.excess > 0 && +b.amount ? `<li>A higher excess usually lowers the premium. Keep at least ${money(b.excess)} in savings so you can afford a claim.</li>` : ''}
      ${c.need && c.frac < 0.995 ? `<li class="txt-bad">${money(c.need - c.funded)}/mo of this premium isn't covered by a flow. <button type="button" class="linkish" data-bm-fund="${b.id}">Fund it</button></li>` : ''}
      ${!b.insType ? `<li class="muted">The policy type is a guess from its name. Set it in the policy form.</li>` : ''}
    </ul>
    <div class="lm-grid2">
      <div><h4>Renewal what-if</h4><div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Change at renewal</th><th>Premium</th><th>Per year</th><th>Difference</th></tr></thead><tbody>
        ${[-10, 0, 5, 10, 20].map(p => `<tr${p === 0 ? ' class="sel"' : ''}><td>${p === 0 ? 'Today' : (p > 0 ? '+' : '') + p + '%'}</td><td class="num">${money(b.amount * (1 + p / 100))}</td><td class="num">${money(y * (1 + p / 100))}</td><td class="num ${p > 0 ? 'txt-bad' : p < 0 ? 'txt-good' : 'muted'}">${p ? (p > 0 ? '+' : '−') + money(Math.abs(y * p / 100)) : '—'}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div><h4>Premiums paid <small class="muted">from bank statements</small></h4>${row?.paid.length ? '<div class="lm-chart" id="imHist"></div>' : '<p class="muted">Upload a bank statement in the <a href="#/bills">Bill Manager</a> to see what was actually paid.</p>'}</div>
    </div>`;
  if (row?.paid.length) drawBillHistory($('#imHist'), b, row.paid);
}
function wireInsuranceManager() {
  const root = $('#tools'), on = () => ui.page === 'insurance';
  root.addEventListener('input', e => {
    if (!on() || e.target.dataset.im !== 'loading') return;
    imUi().loading = +e.target.value || 0; $('#imLoadOut').textContent = imUi().loading + '%';
    clearTimeout(wireInsuranceManager.t); wireInsuranceManager.t = setTimeout(() => { const top = root.scrollTop; renderInsuranceManager(); root.scrollTop = top; }, 160);
  });
  root.addEventListener('keydown', e => { if (on() && e.key === 'Enter' && e.target.matches('tr[tabindex]')) e.target.click(); });
  root.addEventListener('click', e => {
    if (!on()) return;
    const U = imUi(), b = e.target.closest('[data-im-sel],[data-im-type],[data-im-edit],[data-im-add],[data-bm-fund],[data-bm-setamt]'); if (!b) return;
    const d = b.dataset;
    if (d.imSel) {
      U.sel = d.imSel;
      $$('[data-im-sel]').forEach(x => x.classList.toggle('sel', x.dataset.imSel === U.sel && x.closest('.lm-glance')));
      renderImDetail(); $('#imDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (d.imType) { U.type = U.type === d.imType && d.imType !== 'all' ? 'all' : d.imType; const top = root.scrollTop; renderInsuranceManager(); root.scrollTop = top; }
    else if (d.imEdit) openEditorFor(d.imEdit);
    else if ('imAdd' in d) {
      const cat = state.categories.find(c => /insur/i.test(c.name));
      ui.billDraft = { _draft: true, _title: 'New insurance policy', icon: '🛡️', categoryId: cat?.id ?? '', frequency: 'annual', insType: 'car', autopay: true };
      goMaster('bills');
    } else if (d.bmFund) { const x = state.bills.find(y => y.id === d.bmFund); startFlow(autoFrom(x)?.id || state.inflows[0]?.id, d.bmFund); }
    else if (d.bmSetamt) {
      const [id, v] = d.bmSetamt.split(':'), x = state.bills.find(y => y.id === id); if (!x) return;
      const old = x.amount; x.amount = Math.round(+v * 100) / 100;
      persist(() => Store.put('bills', x));
      logActivity('✏️', `Updated policy "${x.name}" from ${money(old)} to ${money(x.amount)} (from bank statement)`, '#/insurance');
      toast(`${x.name} updated to ${money(x.amount)}`);
      renderAll();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Superannuation Manager (Australian rules, 2026–27)                  */
/* ------------------------------------------------------------------ */
// legislated settings for the 2026–27 financial year (ATO key super rates and thresholds)
const SUPER_RULES = {
  fy: '2026–27', sg: 12, mcb: 270830, ccap: 32500, nccap: 130000, tbc: 2100000, bf3: 1840000, bf2: 1970000,
  cfTsb: 500000, div293: 250000, div296: 3000000, div296b: 10000000, listoInc: 37000, listoMax: 500,
  coLow: 49293, coHigh: 64293, coMax: 500, preservation: 60, unrestricted: 65, pensionAge: 67, downsizerAge: 55, downsizer: 300000,
  insMinBal: 6000, insMinAge: 25,
};
// ASFA Retirement Standard, homeowners aged 65–84, June quarter 2026 (lump sums at 67 assume a part Age Pension)
const ASFA = {
  date: 'June quarter 2026',
  comfortable: { single: 56166, couple: 78998, lump: { single: 630000, couple: 730000 } },
  modest: { single: 36548, couple: 52690, lump: { single: 110000, couple: 120000 } },
};
// minimum yearly drawdown from an account-based pension, by age
const MIN_DRAW = [[65, 0.04], [75, 0.05], [80, 0.06], [85, 0.07], [90, 0.09], [95, 0.11], [Infinity, 0.14]];
const minDraw = age => MIN_DRAW.find(([to]) => age < to)[1];
const SUPER_PRODUCTS = { mysuper: 'MySuper', choice: 'Choice', smsf: 'SMSF' };
const PAY_PERIODS = { weekly: ['week', 52], fortnightly: ['fortnight', 26], monthly: ['month', 12] };

const isSuperType = t => SUPER_ON && !!t && (t.id === 'super' || t.id === 'pension' || /super|pension|retire|401|kiwisaver/i.test(t.name || ''));
const superAccts = () => state.inflows.filter(i => isSuperType(typeRec('inflow', i.type)));
const SUPER_DEFAULTS = { wage: 3, infl: 2.5, retReturn: 6.5, std: 'comfortable', household: 'auto', target: 0, endAge: 92 };
const superCfg = () => ({ ...SUPER_DEFAULTS, ...(state.settings.superCfg || {}) });
const smUi = () => (ui.sm ||= { sel: 'all', extraFn: 0, ret: null, fee: 0, age: null, real: true });
// Australian resident tax rates for 2026–27 (excluding offsets), plus the 2% Medicare levy
const TAX_BANDS = [[18200, 0], [45000, 0.15], [135000, 0.30], [190000, 0.37], [Infinity, 0.45]];
const marginalRate = inc => { for (const [top, r] of TAX_BANDS) if (inc <= top) return r + (r ? 0.02 : 0); return 0.47; };
const fyOf = (d = todayDate()) => { const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return { start: new Date(y, 6, 1), end: new Date(y + 1, 5, 30), label: `${y}–${String(y + 1).slice(2)}` }; };

// per-account settings, with older field names still understood
const sgRateOf = a => (a.sgRate === '' || a.sgRate == null ? SUPER_RULES.sg : +a.sgRate) / 100;
const adminPctOf = a => +(a.adminPct ?? 0) || 0;
const investPctOf = a => +(a.investPct ?? a.feePct ?? 0) || 0;
const netReturnOf = a => (a.returnPct === '' || a.returnPct == null ? 7 : +a.returnPct);
const memberOf = a => String(a.member || '').trim() || a.name;
const superAge = (a, d = todayDate()) => (+a.birthYear > 1900 ? d.getFullYear() - a.birthYear + d.getMonth() / 12 : null);
const smMissing = a => [!(+a.birthYear > 1900) && 'birth year', !(+a.superSalary > 0) && +a.balance < 1 && 'salary or balance'].filter(Boolean);
// what an account receives in a full financial year
function acctYear(a, extraFn = 0) {
  const R = SUPER_RULES, base = Math.min(+a.superSalary || 0, R.mcb), emp = base * sgRateOf(a);
  const sac = (+a.sacrifice || 0) + extraFn * 26, ded = +a.personalDed || 0;
  return { emp, sac, ded, conc: emp + sac + ded, nonc: +a.personal || 0 };
}
// group accounts by member: caps, offsets and the total super balance are per person, not per account
function superMembers(accts, extra = {}) {
  const R = SUPER_RULES, map = new Map();
  for (const a of accts) {
    const k = memberOf(a);
    if (!map.has(k)) map.set(k, { name: k, accts: [] });
    map.get(k).accts.push(a);
  }
  return [...map.values()].map(m => {
    const main = [...m.accts].sort((p, q) => (+q.superSalary || 0) - (+p.superSalary || 0))[0];
    const ys = m.accts.map(a => acctYear(a, a === main ? extra[m.name] || 0 : 0));
    const sum = k => ys.reduce((s, y) => s + y[k], 0);
    const tsb = m.accts.reduce((s, a) => s + (+a.balance || 0), 0);
    const income = m.accts.reduce((s, a) => s + (+a.superSalary || 0), 0);
    const ageA = m.accts.find(a => +a.birthYear > 1900), age = ageA ? superAge(ageA) : null;
    const carry = tsb < R.cfTsb ? Math.max(0, ...m.accts.map(a => +a.carryForward || 0)) : 0;
    const conc = sum('conc'), nonc = sum('nonc');
    const ncCap = tsb >= R.tbc || (age != null && age >= 75) ? 0 : R.nccap;
    const bring = !ncCap ? 0 : tsb < R.bf3 ? 3 : tsb < R.bf2 ? 2 : 1;
    const listo = income > 0 && income <= R.listoInc ? Math.min(R.listoMax, conc * 0.15) : 0;
    const co = nonc > 0 && income < R.coHigh && (age == null || age < 71) && tsb < R.tbc
      ? Math.max(0, Math.min(nonc * 0.5, R.coMax - Math.max(0, income - R.coLow) * R.coMax / (R.coHigh - R.coLow))) : 0;
    const d293 = income + conc > R.div293 ? 0.15 * Math.min(conc, income + conc - R.div293) : 0;
    return { ...m, main, emp: sum('emp'), sac: sum('sac'), ded: sum('ded'), conc, nonc, tsb, income, age, carry,
      ccAvail: R.ccap + carry, ncCap, bring, ncAvail: ncCap * bring, listo, co, d293,
      retireAge: +(m.accts.find(a => +a.retireAge)?.retireAge) || R.pensionAge, payFreq: main.payFreq || 'fortnightly' };
  });
}
// month by month: accumulation until each member retires, then an account-based pension paying the household's income target
function superSim(accts, o = {}) {
  const R = SUPER_RULES, C = superCfg();
  const mems = superMembers(accts);
  const A = accts.map(a => {
    const m = mems.find(x => x.accts.includes(a));
    return { a, m, bal: +a.balance || 0, age0: superAge(a) ?? m.age ?? 40, retire: o.age ?? (+a.retireAge || m.retireAge),
      salary: +a.superSalary || 0, extra: a === m.main ? o.extraFn || 0 : 0,
      grow: Math.pow(1 + (o.ret ?? netReturnOf(a)) / 100, 1 / 12) - 1, adminPct: Math.max(0, adminPctOf(a) + (o.fee || 0)) / 100,
      atRet: null, atRetReal: null };
  });
  const primary = A[0], couple = C.household === 'couple' || (C.household === 'auto' && mems.length > 1);
  const target = C.target > 0 ? C.target : ASFA[C.std][couple ? 'couple' : 'single'];
  const N = Math.max(12, Math.round((Math.max(100, C.endAge + 5) - primary.age0) * 12));
  const mInfl = Math.pow(1 + C.infl / 100, 1 / 12), pGrow = Math.pow(1 + C.retReturn / 100, 1 / 12) - 1;
  const tot = { start: A.reduce((s, x) => s + x.bal, 0), employer: 0, sacrifice: 0, deductible: 0, personal: 0, gov: 0, tax: 0, div296: 0, fees: 0, ins: 0, earnings: 0, drawn: 0, retEarn: 0, retFees: 0 };
  const rows = [{ m: 0, age: primary.age0, bal: tot.start, real: tot.start, by: Object.fromEntries(A.map(x => [x.a.id, x.bal])) }];
  let lasts = null, drawing = false;
  for (let m = 1; m <= N; m++) {
    const defl = Math.pow(mInfl, m);
    // Division 296 looks at each member's total balance
    const memBal = new Map(); for (const x of A) memBal.set(x.m.name, (memBal.get(x.m.name) || 0) + x.bal);
    for (const x of A) {
      const age = x.age0 + m / 12;
      if (age < x.retire) {
        if (m % 12 === 1 && m > 1) x.salary *= 1 + C.wage / 100;
        const emp = Math.min(x.salary, R.mcb * Math.pow(1 + C.wage / 100, m / 12)) * sgRateOf(x.a) / 12;
        const sac = ((+x.a.sacrifice || 0) + x.extra * 26) / 12, ded = (+x.a.personalDed || 0) / 12, nonc = age < 75 ? (+x.a.personal || 0) / 12 : 0;
        const conc = emp + sac + ded, inc = x.salary;
        const d293 = inc + conc * 12 > R.div293 ? 0.15 * Math.min(conc * 12, inc + conc * 12 - R.div293) / 12 : 0;
        const listo = inc > 0 && inc <= R.listoInc ? Math.min(R.listoMax, conc * 12 * 0.15) / 12 : 0;
        const co = nonc > 0 && inc < R.coHigh && age < 71 ? Math.max(0, Math.min(nonc * 12 * 0.5, R.coMax - Math.max(0, inc - R.coLow) * R.coMax / (R.coHigh - R.coLow))) / 12 : 0;
        const earn = x.bal * x.grow, tb = memBal.get(x.m.name);
        const d296 = tb > R.div296 && earn > 0 ? earn * (0.15 * (tb - R.div296) + (tb > R.div296b ? 0.10 * (tb - R.div296b) : 0)) / tb : 0;
        const fees = x.bal * x.adminPct / 12 + (+x.a.feeAdmin || 0) / 12, ins = (+x.a.insPremium || 0) / 12;
        const tax = conc * 0.15 + d293;
        x.bal = Math.max(0, x.bal + conc - tax + nonc + listo + co + earn - d296 - fees - ins);
        Object.assign(tot, { employer: tot.employer + emp, sacrifice: tot.sacrifice + sac, deductible: tot.deductible + ded, personal: tot.personal + nonc,
          gov: tot.gov + listo + co, tax: tot.tax + tax, div296: tot.div296 + d296, fees: tot.fees + fees, ins: tot.ins + ins, earnings: tot.earnings + earn });
      } else {
        if (x.atRet == null) { x.atRet = x.bal; x.atRetReal = x.bal / defl; x.retAt = age; }
        // retirement phase: earnings are tax-free up to the transfer balance cap; any excess stays in accumulation, taxed at 15%
        const free = x.bal > R.tbc ? R.tbc / x.bal : 1, earn = x.bal * pGrow * (free + (1 - free) * 0.85);
        const fees = x.bal * x.adminPct / 12 + (+x.a.feeAdmin || 0) / 12;
        x.bal = Math.max(0, x.bal + earn - fees);
        tot.retEarn += earn; tot.retFees += fees;
      }
    }
    // the household starts drawing its income once the primary member has retired
    const retired = A.filter(x => x.atRet != null);
    if (primary.atRet != null && retired.length) {
      drawing = true;
      const pool = retired.reduce((s, x) => s + x.bal, 0), want = target * defl / 12;
      for (const x of retired) {
        const age = x.age0 + m / 12, share = pool > 0 ? want * x.bal / pool : 0;
        const d = Math.min(x.bal, Math.max(share, x.bal * minDraw(age) / 12));
        x.bal -= d; tot.drawn += d;
      }
      if (lasts == null && A.every(x => x.atRet != null) && A.reduce((s, x) => s + x.bal, 0) < 1) lasts = primary.age0 + m / 12;
    }
    if (m % 12 === 0 || m === N) {
      const bal = A.reduce((s, x) => s + x.bal, 0);
      rows.push({ m, age: primary.age0 + m / 12, bal, real: bal / defl, by: Object.fromEntries(A.map(x => [x.a.id, x.bal])), drawing });
    }
  }
  const atRet = A.reduce((s, x) => s + (x.atRet ?? x.bal), 0), atRetReal = A.reduce((s, x) => s + (x.atRetReal ?? 0), 0);
  return { A, rows, tot, atRet, atRetReal, lasts, target, couple, primary, retireAge: primary.retire, years: Math.max(0, primary.retire - primary.age0) };
}
// concessional contributions this financial year (used by reminders)
const superThisFY = a => acctYear(a);
function drawSuperProjection(el, series, real, marks) {
  const f = chartFrame(el, 280);
  const all = series.flatMap(s => s.rows);
  const x = d3.scaleLinear().domain(d3.extent(all, d => d.age)).range([f.m.l, f.W - f.m.r]);
  const y = d3.scaleLinear().domain([0, d3.max(all, d => (real ? d.real : d.bal)) || 1]).nice().range([f.H - f.m.b, f.m.t]);
  chartAxes(f, x, y, null, v => `${Math.round(v)}`);
  marks.filter(mk => mk.age > x.domain()[0] && mk.age < x.domain()[1]).forEach((mk, i) => {
    f.svg.append('line').attr('class', 'sm-mark').attr('x1', x(mk.age)).attr('x2', x(mk.age)).attr('y1', f.m.t).attr('y2', f.H - f.m.b);
    f.svg.append('text').attr('class', 'sm-mark-t').attr('x', x(mk.age) + 4).attr('y', f.m.t + 10 + i * 13).text(mk.label);
  });
  const line = d3.line().x(d => x(d.age)).y(d => y(real ? d.real : d.bal)).curve(d3.curveMonotoneX);
  for (const s of series) f.svg.append('path').datum(s.rows).attr('class', 'sm-line' + (s.base ? ' base' : '') + (s.thin ? ' thin' : '')).attr('stroke', s.color).attr('d', line);
  const main = series.find(s => s.main) || series[series.length - 1];
  chartHover(el, f, d => x(d.age), main.rows, d => `<div class="lm-tip-h">Age ${Math.floor(d.age)}${d.drawing ? ' · drawing an income' : ''}</div>`
    + series.map(s => { const r = s.rows.find(q => q.m === d.m) || s.rows[s.rows.length - 1]; return tipRow(s.color, esc(s.name), money(real ? r.real : r.bal)); }).join('')
    + `<div class="tt-sub">${real ? "in today's dollars" : 'future dollars'}</div>`,
    mx => { const a = x.invert(mx); let i = 0; main.rows.forEach((r, k) => { if (Math.abs(r.age - a) < Math.abs(main.rows[i].age - a)) i = k; }); return i; });
}

function renderSuperManager() {
  const el = $('#tools'); if (!el || !state) return;
  const U = smUi(), C = superCfg(), R = SUPER_RULES, accts = superAccts(), fy = fyOf(), t = todayDate();
  const head = `<header class="lm-head">
      <div><h2>🦘 Superannuation Manager</h2>
      <p>Your super under Australian rules for ${R.fy}: the ${R.sg}% Super Guarantee paid with each payday, concessional and non-concessional caps per person, government contributions, Division 293 and 296 tax, preservation and access, and an account-based pension in retirement measured against the ASFA Retirement Standard. Estimates only, not financial advice.</p></div>
      <div class="cm-head-actions"><a class="btn ghost sm" href="#/master/inflows">✎ Add or edit super accounts</a></div>
    </header>`;
  if (!accts.length) {
    el.innerHTML = `<div class="lm cm sm">${head}<div class="tool-empty cm-empty"><div class="tool-ico">🦘</div><h2>No super accounts yet</h2>
      <p>Add an inflow account with the type <b>Superannuation</b> in Master Data → Inflow accounts. Its form asks for the member, salary, contributions, fees (as shown in your fund's PDS), net return and birth year.</p>
      <a class="btn primary" href="#/master/inflows">＋ Add a super account</a></div></div>`;
    return;
  }
  const allMems = superMembers(accts);
  if (U.sel !== 'all' && !allMems.some(m => m.name === U.sel)) U.sel = 'all';
  const shown = U.sel === 'all' ? accts : accts.filter(a => memberOf(a) === U.sel);
  const colors = ['#8ea2ff', '#2dd4bf', '#f5a524', '#f472b6', '#a3e635'];
  const colorOf = a => colors[accts.indexOf(a) % colors.length];
  const what = { extraFn: U.extraFn, ret: U.ret, fee: U.fee, age: U.age }, hasWhat = U.extraFn || U.ret != null || U.fee || U.age != null;
  const S = superSim(shown, what), B = hasWhat ? superSim(shown) : S;
  const mems = superMembers(shown, Object.fromEntries(superMembers(shown).map(m => [m.name, U.extraFn])));
  const one = mems.length === 1 ? mems[0] : null;
  const fyDone = Math.min(1, Math.max(0, dayDiff(fy.start, t) / 365));
  const lump = ASFA[C.std].lump[S.couple ? 'couple' : 'single'];
  const at67 = (() => { const r = S.rows.reduce((p, q) => (Math.abs(q.age - R.pensionAge) < Math.abs(p.age - R.pensionAge) ? q : p)); return r.real; })();
  const missing = shown.filter(a => smMissing(a).length);
  const tot = S.tot, parts = [['Balance today', tot.start, '#8ea2ff'], ['Employer (SG)', tot.employer, '#2dd4bf'], ['Salary sacrifice', tot.sacrifice, '#a3e635'],
    ['Personal deductible', tot.deductible, '#84cc16'], ['After-tax contributions', tot.personal, '#facc15'], ['Government (LISTO, co-contribution)', tot.gov, '#22d3ee'],
    ['Investment earnings', tot.earnings, '#60a5fa'], ['Contributions tax (15% + Div 293)', -tot.tax, '#f87171'], ['Division 296 tax', -tot.div296, '#ef4444'],
    ['Administration fees', -tot.fees, '#fb923c'], ['Insurance premiums', -tot.ins, '#f472b6']].filter(p => Math.abs(p[1]) >= 1);
  const big = Math.max(...parts.map(p => Math.abs(p[1])));
  const mr = one ? marginalRate(one.income) : 0, extraYear = U.extraFn * 26;
  const lastsTxt = S.lasts ? `age ${Math.floor(S.lasts)}` : `beyond ${Math.floor(S.rows[S.rows.length - 1].age)}`;
  const fees50 = a => (+a.feeAdmin || 0) + (adminPctOf(a) + investPctOf(a)) / 100 * 50000;
  const flag = (cond, cls, html) => (cond ? `<li class="${cls}">${html}</li>` : '');

  el.innerHTML = `<div class="lm cm sm">${head}
    ${allMems.length > 1 ? `<div class="lm-pick">${[{ name: 'all' }, ...allMems].map(m => `<button type="button" class="chip${U.sel === m.name ? ' active' : ''}" data-sm-sel="${esc(m.name)}">${m.name === 'all' ? 'Household' : '👤 ' + esc(m.name)}</button>`).join('')}</div>` : ''}
    ${missing.length ? `<div class="cm-fresh warn"><span>ℹ️</span><div>${missing.map(a => `<b>${esc(a.name)}</b> needs a ${smMissing(a).join(' and ')}`).join('; ')} for an accurate projection. <button type="button" class="linkish" data-sm-edit="${missing[0].id}">Add it</button></div></div>` : ''}
    <section class="lm-kpis">
      ${kpi('Total super balance', money(mems.reduce((s, m) => s + m.tsb, 0)), mems.map(m => `${esc(m.name)} ${money(m.tsb, true)}`).join(' · '))}
      ${kpi(`At retirement${S.A.length === 1 ? ` (age ${S.retireAge})` : ''}`, money(U.real ? S.atRetReal : S.atRet, true), U.real ? `today's dollars · ${money(S.atRet, true)} future` : `future dollars · ${money(S.atRetReal, true)} today`, 'good')}
      ${kpi(`ASFA ${C.std} (${S.couple ? 'couple' : 'single'})`, `${money(S.target, true)}/yr`, `needs about ${money(lump, true)} at ${R.pensionAge}; you're on track for ${money(at67, true)}`, at67 >= lump ? 'good' : 'bad')}
      ${kpi('Income lasts until', lastsTxt, `${money(S.target, true)} a year in today's dollars, without the Age Pension`, !S.lasts || S.lasts >= C.endAge ? 'good' : 'bad')}
      ${kpi(`Concessional ${fy.label}`, one ? money(one.conc) : money(mems.reduce((s, m) => s + m.conc, 0)), one ? `${fmtPct(one.conc / one.ccAvail * 100, 0)} of ${money(one.ccAvail, true)} available` : 'per person caps below', mems.some(m => m.conc > m.ccAvail) ? 'bad' : '')}
      ${kpi('Fees on $50,000', shown.length === 1 ? money(fees50(shown[0])) : money(Math.min(...shown.map(fees50))) + '–' + money(Math.max(...shown.map(fees50))), 'standard comparison: admin + investment fees a year', '')}
    </section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Projection to age ${Math.round(S.rows[S.rows.length - 1].age)}</h3>
        <div class="seg" role="group"><button type="button" class="${U.real ? 'active' : ''}" data-sm-real="1">Today's $</button><button type="button" class="${U.real ? '' : 'active'}" data-sm-real="0">Future $</button></div></div>
        <div class="lm-chart" id="smChart"></div>
        <p class="form-note">Accumulation until ${S.A.length > 1 ? 'each member retires' : `age ${S.retireAge}`}, then an account-based pension paying ${money(S.target, true)} a year (rising with inflation), at least the legal minimum drawdown. Returns ${C.retReturn}% in retirement, tax-free up to the ${money(R.tbc, true)} transfer balance cap. Ages on the axis are ${esc(memberOf(S.primary.a))}'s.${hasWhat ? ' Dashed: without your what-ifs.' : ''}</p></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>What-ifs</h3><button type="button" class="linkish" data-sm-reset>Reset</button></div>
        <div class="sm-whatif">
          <label class="field"><span>Extra salary sacrifice per fortnight${mems.length > 1 ? ', each' : ''} <b>${money(U.extraFn)}</b></span><input type="range" data-sm="extraFn" min="0" max="1000" step="10" value="${U.extraFn}"></label>
          <label class="field"><span>Net return <b>${(U.ret ?? netReturnOf(shown[0])).toFixed(1)}% a year</b></span><input type="range" data-sm="ret" min="2" max="10" step="0.5" value="${U.ret ?? netReturnOf(shown[0])}"></label>
          <label class="field"><span>Change in admin fees <b>${U.fee > 0 ? '+' : ''}${U.fee.toFixed(2)}% of balance</b></span><input type="range" data-sm="fee" min="-1" max="1" step="0.05" value="${U.fee}"></label>
          <label class="field"><span>Retire at <b>${U.age ?? S.retireAge}</b></span><input type="range" data-sm="age" min="${R.preservation}" max="75" step="1" value="${U.age ?? S.retireAge}"></label>
        </div>
        <ul class="lm-insights">
          ${flag(hasWhat, '', `${S.atRetReal >= B.atRetReal ? 'Adds' : 'Takes away'} <b>${money(Math.abs(S.atRetReal - B.atRetReal), true)}</b> at retirement in today's dollars; income lasts until ${lastsTxt} (was ${B.lasts ? 'age ' + Math.floor(B.lasts) : 'beyond ' + Math.floor(B.rows[B.rows.length - 1].age)}).`)}
          ${flag(U.extraFn && one, '', `Sacrificing ${money(extraYear, true)} a year costs about <b>${money(extraYear * (1 - mr), true)}</b> in take-home pay at a ${(mr * 100).toFixed(0)}% marginal rate (incl. Medicare); it's taxed at 15% in super instead, saving about ${money(Math.max(0, extraYear * (mr - 0.15)), true)}.`)}
          ${flag(U.age != null && U.age < R.unrestricted, 'muted', `Retiring before ${R.unrestricted} means meeting the retirement condition of release: you can reach your super from ${R.preservation} once you've left work.`)}
          ${flag(U.age != null && U.age < R.pensionAge, 'muted', `The Age Pension isn't available until ${R.pensionAge}, so the gap is funded from super alone.`)}
        </ul></section>
    </div>
    <section class="card lm-card"><div class="lm-card-h"><h3>Contributions ${fy.label}</h3><small class="muted">per person · 1 July – 30 June · ${Math.round(fyDone * 100)}% of the year gone</small></div>
      <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Member</th><th>Super Guarantee</th><th>Salary sacrifice &amp; deductible</th><th>Concessional cap</th><th>Non-concessional</th><th>Government</th></tr></thead><tbody>
        ${mems.map(m => { const u = m.conc / m.ccAvail, per = PAY_PERIODS[m.payFreq] || PAY_PERIODS.fortnightly;
          return `<tr><td><span class="lm-name">👤 ${esc(m.name)}</span><small>${m.age != null ? `age ${Math.floor(m.age)} · ` : ''}TSB ${money(m.tsb, true)}${m.income ? ` · salary ${money(m.income, true)}` : ''}</small></td>
          <td class="num">${money(m.emp)}<small>${money(m.emp / per[1])} each ${per[0]} (Payday Super)</small></td>
          <td class="num">${money(m.sac + m.ded)}${m.ded ? `<small>${money(m.ded)} deductible</small>` : ''}</td>
          <td><div class="lm-share bm-fund ${u > 1 ? 'none' : u > 0.9 ? 'partial' : 'ok'}"><i style="width:${Math.min(100, u * 100).toFixed(0)}%"></i></div><small>${money(m.conc, true)} of ${money(m.ccAvail, true)}${m.carry ? ` (incl. ${money(m.carry, true)} carried forward)` : ''} · ~${money(m.conc * fyDone, true)} so far</small></td>
          <td class="num">${money(m.nonc)}<small>${m.ncCap ? `cap ${money(m.ncCap, true)}${m.bring > 1 ? ` · up to ${money(m.ncAvail, true)} with bring-forward` : ''}` : 'nil cap'}</small></td>
          <td class="num">${m.listo || m.co ? money(m.listo + m.co) : '—'}<small>${m.listo ? `LISTO ${money(m.listo)}` : ''}${m.listo && m.co ? ' · ' : ''}${m.co ? `co-contribution ${money(m.co)}` : ''}${!m.listo && !m.co ? 'not eligible' : ''}</small></td></tr>`; }).join('')}
      </tbody></table></div>
      <ul class="lm-insights">
        ${mems.map(m => [
          flag(m.conc > m.ccAvail, 'txt-bad', `<b>${esc(m.name)}</b>: concessional contributions of ${money(m.conc)} exceed the ${money(m.ccAvail)} available. The excess is taxed at the marginal rate (less a 15% offset) unless released.`),
          flag(m.conc <= m.ccAvail && m.ccAvail - m.conc >= 500 && m.income > R.coHigh, '', `<b>${esc(m.name)}</b> has <b>${money(m.ccAvail - m.conc)}</b> of concessional cap left. Salary sacrifice or a personal deductible contribution is taxed at 15% instead of ${(marginalRate(m.income) * 100).toFixed(0)}%.`),
          flag(m.tsb < R.cfTsb && !m.carry && m.income > R.coHigh, 'muted', `<b>${esc(m.name)}</b>'s balance is under ${money(R.cfTsb, true)}, so unused concessional cap from the last five years can be carried forward. Check myGov and enter it on the account.`),
          flag(m.nonc > m.ncAvail, 'txt-bad', `<b>${esc(m.name)}</b>: after-tax contributions of ${money(m.nonc)} exceed the ${money(m.ncAvail)} allowed.`),
          flag(m.co === 0 && m.nonc === 0 && m.income > 0 && m.income < R.coHigh, '', `<b>${esc(m.name)}</b> could get a government co-contribution of up to ${money(Math.max(0, R.coMax - Math.max(0, m.income - R.coLow) * R.coMax / (R.coHigh - R.coLow)))} by making an after-tax contribution (50c per $1).`),
          flag(m.d293 > 0, 'txt-warn', `<b>${esc(m.name)}</b>: income plus concessional contributions is over ${money(R.div293, true)}, so Division 293 adds about ${money(m.d293)} of tax.`),
          flag(m.tsb > R.div296, 'txt-warn', `<b>${esc(m.name)}</b>: a balance over ${money(R.div296, true)} means Division 296 tax on part of the earnings.`),
          flag(m.income > R.mcb, 'muted', `<b>${esc(m.name)}</b>: the employer only has to pay SG on earnings up to ${money(R.mcb)} (the maximum contribution base).`),
        ].join('')).join('')}
        <li class="muted">Since 1 July 2026, employers pay SG with each payday and it must reach your fund within 7 business days. Check your fund's transactions against the amounts above.</li>
      </ul></section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Where the money comes from</h3><small class="muted">today to retirement, future dollars${hasWhat ? ', with what-ifs' : ''}</small></div>
        <div class="sm-parts">${parts.map(([n, v, c]) => `<div class="sm-part"><span>${n}</span><div class="sm-bar"><i style="width:${(Math.abs(v) / big * 100).toFixed(1)}%;background:${c}"></i></div><b class="${v < 0 ? 'txt-bad' : ''}">${v < 0 ? '−' : ''}${money(Math.abs(v), true)}</b></div>`).join('')}
          <div class="sm-part total"><span>At retirement</span><div></div><b>${money(S.atRet, true)}</b></div></div>
        <p class="form-note">In retirement to age ${Math.round(S.rows[S.rows.length - 1].age)}: ${money(S.tot.drawn, true)} paid out as income, ${money(S.tot.retEarn, true)} earned tax-free and ${money(S.tot.retFees, true)} in fees.${S.A.length > 1 ? ' Each member\'s contributions stop when they retire.' : ''}</p></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>Access and retirement rules</h3><small class="muted">per member</small></div>
        <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th>Member</th><th>Age</th><th>Can access</th><th>Age Pension</th><th>Minimum drawdown</th></tr></thead><tbody>
          ${mems.map(m => { const age = m.age; const yrs = n => (age == null ? '—' : n <= age ? 'now' : `in ${Math.ceil(n - age)} yrs`);
            return `<tr><td><span class="lm-name">👤 ${esc(m.name)}</span></td><td>${age == null ? '—' : Math.floor(age)}</td>
            <td>${yrs(R.preservation)}<small>from ${R.preservation} if retired, ${R.unrestricted} regardless</small></td><td>${yrs(R.pensionAge)}<small>from ${R.pensionAge}, means tested</small></td>
            <td>${age == null ? '—' : `${(minDraw(Math.max(age, m.retireAge)) * 100).toFixed(0)}%`}<small>at ${Math.max(Math.floor(age ?? 0), m.retireAge)}</small></td></tr>`; }).join('')}
        </tbody></table></div>
        <ul class="lm-insights">
          ${mems.map(m => [
            flag(m.age != null && m.age >= R.preservation && m.age < R.unrestricted, '', `<b>${esc(m.name)}</b> has reached preservation age: a transition-to-retirement pension can pay up to 10% of the balance a year while still working.`),
            flag(m.age != null && m.age >= R.downsizerAge, '', `<b>${esc(m.name)}</b> can make a downsizer contribution of up to ${money(R.downsizer, true)} from the sale of a home held 10+ years; it doesn't count towards the caps.`),
          ].join('')).join('')}
          <li class="muted">Minimum drawdowns: under 65 4%, 65–74 5%, 75–79 6%, 80–84 7%, 85–89 9%, 90–94 11%, 95+ 14%. Up to ${money(R.tbc, true)} each can move into the tax-free retirement phase.</li>
        </ul></section>
    </div>
    <section class="card lm-card"><div class="lm-card-h"><h3>Accounts</h3><small class="muted">fees and insurance as shown in each fund's PDS</small></div>
      <div class="lm-table-wrap"><table class="lm-table lm-glance"><thead><tr><th>Account</th><th>Balance</th><th>Net return</th><th>Admin fees</th><th>Investment fees</th><th>Fees on $50k</th><th>Insurance</th><th>Performance test</th><th></th></tr></thead><tbody>
        ${shown.map(a => `<tr><td><span class="lm-name"><span class="cm-sw" style="background:${colorOf(a)}"></span>${esc(a.name)}</span><small>${esc(memberOf(a))} · ${SUPER_PRODUCTS[a.product] || 'Product not set'}${a.institution ? ' · ' + esc(a.institution) : ''}</small></td>
          <td class="num">${money(a.balance)}</td><td class="num">${netReturnOf(a).toFixed(1)}%</td>
          <td class="num">${money(+a.feeAdmin || 0)}/yr<small>+ ${adminPctOf(a).toFixed(2)}%</small></td><td class="num">${investPctOf(a).toFixed(2)}%<small>in the net return</small></td>
          <td class="num"><b>${money(fees50(a))}</b></td><td class="num">${+a.insPremium ? money(a.insPremium) + '/yr' : '—'}</td>
          <td>${a.product === 'smsf' ? '<small class="muted">not tested</small>' : a.perfTest === 'fail' ? '<span class="txt-bad">✗ Failed</span>' : a.perfTest === 'pass' ? '<span class="txt-good">✓ Passed</span>' : '<small class="muted">not recorded</small>'}</td>
          <td><button type="button" class="btn ghost sm" data-sm-edit="${a.id}">✎</button></td></tr>`).join('')}
      </tbody></table></div>
      <ul class="lm-insights">
        ${mems.filter(m => m.accts.length > 1).map(m => `<li class="txt-warn"><b>${esc(m.name)}</b> has ${m.accts.length} super accounts, paying ${money(m.accts.reduce((s, a) => s + (+a.feeAdmin || 0) + (+a.insPremium || 0), 0))} a year in fixed fees and premiums across them. Consider consolidating through myGov, after checking any insurance you'd lose.</li>`).join('')}
        ${shown.filter(a => a.perfTest === 'fail').map(a => `<li class="txt-bad"><b>${esc(a.name)}</b> failed APRA's annual performance test. Compare it on the ATO's YourSuper comparison tool.</li>`).join('')}
        ${shown.filter(a => +a.insPremium > 0 && superAge(a) != null && superAge(a) < R.insMinAge).map(a => `<li class="muted"><b>${esc(a.name)}</b>: members under ${R.insMinAge} only have insurance in super if they opted in.</li>`).join('')}
        ${shown.filter(a => +a.insPremium > 0 && +a.balance < R.insMinBal).map(a => `<li class="muted"><b>${esc(a.name)}</b>: accounts under ${money(R.insMinBal)} only keep insurance if you opted in, and cover stops after 16 months without contributions.</li>`).join('')}
        ${shown.filter(a => !a.perfTest && a.product !== 'smsf').length ? '<li class="muted">Record each fund\'s latest APRA performance test result on the account (Pass or Fail) to have failing funds flagged.</li>' : ''}
      </ul></section>
    <section class="card lm-card"><div class="lm-card-h"><h3>Assumptions</h3><small class="muted">saved for all accounts</small></div>
      <div class="cm-map sm-cfg">
        <label class="field"><span>Retirement standard</span><select data-sm-cfg="std"><option value="comfortable"${C.std === 'comfortable' ? ' selected' : ''}>ASFA comfortable</option><option value="modest"${C.std === 'modest' ? ' selected' : ''}>ASFA modest</option></select></label>
        <label class="field"><span>Household</span><select data-sm-cfg="household">${[['auto', 'From the accounts'], ['single', 'Single'], ['couple', 'Couple']].map(([v, l]) => `<option value="${v}"${C.household === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        ${[['target', 'Own income target ($/yr, 0 = ASFA)', 1000], ['wage', 'Salary growth (%/yr)', 0.1], ['infl', 'Inflation (%/yr)', 0.1], ['retReturn', 'Return in retirement (%/yr)', 0.1], ['endAge', 'Plan to age', 1]]
          .map(([k, l, s]) => `<label class="field"><span>${l}</span><input type="number" inputmode="decimal" step="${s}" min="0" data-sm-cfg="${k}" value="${C[k]}"></label>`).join('')}
      </div>
      <p class="form-note">Rules for ${R.fy}: SG ${R.sg}%, maximum contribution base ${money(R.mcb)}, concessional cap ${money(R.ccap)}, non-concessional cap ${money(R.nccap)} (bring-forward under ${money(R.bf3, true)} / ${money(R.bf2, true)}), transfer balance cap ${money(R.tbc, true)}, Division 293 at ${money(R.div293, true)}, Division 296 above ${money(R.div296, true)}, LISTO up to ${money(R.listoMax)} under ${money(R.listoInc)}, co-contribution up to ${money(R.coMax)} (income ${money(R.coLow)}–${money(R.coHigh)}). ASFA Retirement Standard, ${ASFA.date}. Thresholds are indexed in later years; the projection holds them at today's values except the maximum contribution base.</p></section>
  </div>`;
  const series = [];
  if (hasWhat) series.push({ name: 'Without what-ifs', color: '#64748b', base: true, rows: B.rows });
  if (shown.length > 1) for (const a of shown) series.push({ name: a.name, color: colorOf(a), thin: true, rows: S.rows.map(r => ({ ...r, bal: r.by[a.id], real: r.by[a.id] * (r.real / (r.bal || 1)) })) });
  series.push({ name: shown.length > 1 ? 'Household' : shown[0].name, color: shown.length > 1 ? '#e2e8f0' : colorOf(shown[0]), main: true, rows: S.rows });
  const age0 = S.primary.age0;
  drawSuperProjection($('#smChart'), series, U.real, [{ age: R.preservation, label: 'access 60' }, { age: S.retireAge, label: 'retire' }, { age: R.pensionAge, label: 'Age Pension' }]
    .filter((m, i, arr) => m.age > age0 && arr.findIndex(x => x.age === m.age) === i));
}
function wireSuperManager() {
  const root = $('#tools'), on = () => ui.page === 'super';
  let t;
  root.addEventListener('input', e => {
    if (!on() || !e.target.dataset.sm) return;
    const U = smUi(), k = e.target.dataset.sm; U[k] = +e.target.value;
    const lbl = e.target.previousElementSibling?.querySelector('b');
    if (lbl) lbl.textContent = k === 'extraFn' ? money(U[k]) : k === 'ret' ? `${U[k].toFixed(1)}% a year` : k === 'fee' ? `${U[k] > 0 ? '+' : ''}${U[k].toFixed(2)}% of balance` : String(U[k]);
    clearTimeout(t); t = setTimeout(() => { const top = root.scrollTop, f = document.activeElement?.dataset.sm; renderSuperManager(); root.scrollTop = top; if (f) $(`[data-sm="${f}"]`)?.focus(); }, 200);
  });
  root.addEventListener('change', e => {
    if (!on() || !e.target.dataset.smCfg) return;
    const k = e.target.dataset.smCfg, raw = e.target.value;
    const v = ['std', 'household'].includes(k) ? raw : +raw;
    if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) return toast('Enter a number', 'error');
    state.settings.superCfg = { ...(state.settings.superCfg || {}), [k]: v };
    persist(() => Store.saveSettings(state.settings));
    const top = root.scrollTop; renderSuperManager(); root.scrollTop = top;
  });
  root.addEventListener('click', e => {
    if (!on()) return;
    const U = smUi(), b = e.target.closest('[data-sm-sel],[data-sm-edit],[data-sm-reset],[data-sm-real]'); if (!b) return;
    const d = b.dataset;
    if (d.smEdit) { openEditorFor(d.smEdit); return; }
    if (d.smSel) U.sel = d.smSel;
    else if ('smReset' in d) Object.assign(U, { extraFn: 0, ret: null, fee: 0, age: null });
    else if (d.smReal) U.real = d.smReal === '1';
    const top = root.scrollTop; renderSuperManager(); root.scrollTop = top;
  });
}

// task bar tools
/* ------------------------------------------------------------------ */
/* Settings: email alerts                                              */
/* ------------------------------------------------------------------ */
const MAIL_HORIZON = 35;                 // days of emails planned ahead each time the vault is open
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAIL_FREQS = { event: 'When it happens', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
// what each kind of rule watches; "dated" rules can send one email per item ahead of its date
const RULE_TYPES = {
  upcoming: { icon: '📅', label: 'Payments coming up', dated: true, params: { days: 3, manualOnly: false },
    describe: r => `${r.manualOnly ? 'Manual payments' : 'Loan, card and bill payments'} due in the next ${r.days} day${r.days == 1 ? '' : 's'}` },
  overdue: { icon: '⏰', label: 'Manual payments overdue', dated: true, params: {},
    describe: () => 'Manual payments whose due date has passed (skipped when a bank statement shows them paid)' },
  renewal: { icon: '🛡️', label: 'Insurance renewals', dated: true, params: { days: 30 },
    describe: r => `Policies renewing in the next ${r.days} days` },
  cashShort: { icon: '⚠️', label: 'Cash in Hand short', params: {},
    describe: () => "Cash in Hand is less than this month's payments still due" },
  cardUtil: { icon: '💳', label: 'Credit card utilisation', params: { pct: 50 },
    describe: r => `A card's balance is ${r.pct}% or more of its limit` },
  unfunded: { icon: '🔌', label: 'Not covered by flows', params: {},
    describe: () => "Loans, cards or bills whose payments aren't fully funded by a flow" },
  priceChange: { icon: '📈', label: 'Bill price changes', params: {},
    describe: () => 'A bank statement shows a bill was paid at a different amount' },
  superCap: { icon: '🦘', label: 'Super contribution caps', params: {},
    describe: () => 'A member is over the concessional or non-concessional cap' },
  digest: { icon: '🗞️', label: 'Summary', params: {},
    describe: () => 'Cash in Hand, reserved cash, investments, payments in the next 7 days and anything needing attention' },
};
const DEFAULT_RULES = [
  { type: 'upcoming', on: true, freq: 'daily', time: '07:30', days: 3, manualOnly: true },
  { type: 'digest', on: true, freq: 'weekly', time: '08:00', weekday: 1 },
  { type: 'cashShort', on: true, freq: 'event', time: '08:00' },
  { type: 'renewal', on: true, freq: 'event', time: '09:00', days: 30 },
  { type: 'overdue', on: false, freq: 'daily', time: '18:00' },
];
function mailCfg() {
  const m = state.settings.mail ||= { enabled: false, to: [], hide: false, rules: null };
  if (m.rules) m.rules = m.rules.filter(r => RULE_TYPES[r.type]);
  if (!m.rules) m.rules = DEFAULT_RULES.map(r => ({ id: uid(), weekday: 1, monthday: 1, ...RULE_TYPES[r.type].params, ...r }));
  return m;
}
const saveMailCfg = () => { persist(() => Store.saveSettings(state.settings)); mailSyncSoon(); };
const freqText = r => r.freq === 'event' ? (RULE_TYPES[r.type].dated ? `once per item, at ${r.time}` : `once when it starts, then on each change`)
  : r.freq === 'daily' ? `every day at ${r.time}` : r.freq === 'weekly' ? `${WEEKDAYS[r.weekday]}s at ${r.time}` : `on day ${r.monthday} of each month at ${r.time}`;
const atTime = (d, hhmm) => { const [h, m] = String(hhmm || '08:00').split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 0, m || 0); };
const ymdKey = d => isoDate(d).replace(/-/g, '');
const plainText = s => new DOMParser().parseFromString(String(s), 'text/html').body.textContent;

// what a rule would report on a given day: a list of {text, html, key, date}
function ruleFindings(r, day) {
  const M = metrics(), mm = v => money(v);
  const label = row => row.kind === 'card' ? 'card repayment' : row.kind === 'loan' ? 'loan repayment' : 'bill';
  const rowsBetween = (from, to) => {
    const out = [];
    for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1))
      out.push(...upcomingFor(d.getFullYear(), d.getMonth()).rows.filter(x => x.date >= from && x.date <= to));
    return out;
  };
  switch (r.type) {
    case 'upcoming':
      return rowsBetween(day, addDays(day, +r.days || 0)).filter(x => !r.manualOnly || !x.item.autopay).map(x => ({
        key: `${x.item.id}:${ymdKey(x.date)}`, date: x.date,
        text: `${x.item.name} (${label(x)}) ${mm(x.amount)} due ${fmtD(x.date, { weekday: 'short', day: 'numeric', month: 'short' })}${x.item.autopay ? ` · autopay${autoFrom(x.item) ? ' from ' + autoFrom(x.item).name : ''}` : ' · pay it yourself'}` }));
    case 'overdue': {
      const bank = state.bankStatements?.length ? bankTxns().filter(t => t.amt > 0) : [];
      return rowsBetween(addDays(day, -7), addDays(day, -1)).filter(x => !x.item.autopay)
        .filter(x => !(x.kind === 'bill' && bank.some(t => Math.abs(dayDiff(x.date, t.date)) <= 6 && billTextMatch(x.item, t.desc))))
        .map(x => ({ key: `${x.item.id}:${ymdKey(x.date)}`, date: x.date, text: `${x.item.name} (${label(x)}) ${mm(x.amount)} was due ${fmtD(x.date, { weekday: 'short', day: 'numeric', month: 'short' })}. Check it's been paid.` }));
    }
    case 'renewal':
      return insPolicies().map(b => ({ b, d: insRenewal(b) })).filter(x => x.d && x.d >= day && dayDiff(day, x.d) <= (+r.days || 30))
        .map(x => ({ key: `${x.b.id}:${ymdKey(x.d)}`, date: x.d, text: `${x.b.name}${x.b.insurer ? ' (' + x.b.insurer + ')' : ''} renews ${fmtD(x.d, { day: 'numeric', month: 'short', year: 'numeric' })} at ${mm(insYearly(x.b))} a year. Compare quotes before then.` }));
    case 'cashShort': {
      const f = cashFigures();
      return f.cash < f.stillDue ? [{ key: `${fmtD(todayDate(), { month: 'numeric', year: 'numeric' })}:${Math.round((f.stillDue - f.cash) / 500)}`, text: `Cash in Hand (${mm(f.cash)}) is ${mm(f.stillDue - f.cash)} short of the ${mm(f.stillDue)} of payments still due this month.` }] : [];
    }
    case 'cardUtil':
      return state.cards.filter(k => +k.creditLimit && (+k.balance || 0) / k.creditLimit * 100 >= (+r.pct || 50)).map(k => {
        const u = (+k.balance || 0) / k.creditLimit * 100;
        return { key: `${k.id}:${Math.floor(u / 10)}`, text: `${k.name} is at ${u.toFixed(0)}% of its limit (${mm(k.balance)} of ${mm(k.creditLimit)}).` };
      });
    case 'unfunded':
      return [...state.loans.map(x => ['loan', x]), ...state.cards.map(x => ['card', x]), ...state.bills.map(x => ['bill', x])]
        .map(([k, x]) => ({ x, c: coverage(k, x, M) })).filter(o => o.c.need > 0.5 && o.c.frac < 0.995)
        .map(o => ({ key: `${o.x.id}:${Math.round(o.c.funded)}`, text: `${o.x.name}: ${mm(o.c.need - o.c.funded)} a month isn't covered by a flow.` }));
    case 'priceChange': {
      const A = state.bankStatements?.length ? billAnalysis('all') : null;
      return (A?.rows || []).filter(x => x.changed).map(x => ({ key: `${x.b.id}:${Math.round(x.ref * 100)}`, text: `${x.b.name}: ${x.variable ? 'payments averaged' : 'last paid'} ${mm(x.ref)}, ${x.change > 0 ? 'up' : 'down'} ${Math.abs(x.change).toFixed(0)}% on the ${mm(x.b.amount)} recorded.` }));
    }
    case 'superCap':
      return superMembers(superAccts()).flatMap(m => [
        m.conc > m.ccAvail && { key: `${m.name}:cc:${fyOf().label}`, text: `${m.name}: concessional contributions of ${mm(m.conc)} are over the ${mm(m.ccAvail)} available for ${fyOf().label}.` },
        m.nonc > m.ncAvail && { key: `${m.name}:ncc:${fyOf().label}`, text: `${m.name}: after-tax contributions of ${mm(m.nonc)} are over the ${mm(m.ncAvail)} allowed.` },
      ]).filter(Boolean);
    case 'digest': {
      const f = cashFigures(), next = rowsBetween(day, addDays(day, 7));
      const warn = reminders().filter(x => x.level !== 'info').map(x => plainText(x.text));
      return [
        { text: `Cash in Hand ${mm(f.cash)} · Reserved this month ${mm(f.reserved)} (${mm(f.stillDue)} still due) · Investments ${mm(f.investments)}` },
        { text: next.length ? `Next 7 days: ${next.length} payment${next.length === 1 ? '' : 's'}, ${mm(next.reduce((s, x) => s + x.amount, 0))}` : 'No payments in the next 7 days.' },
        ...next.slice(0, 12).map(x => ({ text: `  ${fmtD(x.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${x.item.name} ${mm(x.amount)}${x.item.autopay ? ' (autopay)' : ''}` })),
        ...(warn.length ? [{ text: 'Needs attention:' }, ...warn.slice(0, 8).map(w => ({ text: '  ' + w }))] : []),
      ];
    }
  }
  return [];
}
// render the email for some findings
function mailCompose(r, items, when) {
  const T = RULE_TYPES[r.type], cfg = mailCfg(), link = location.origin + location.pathname;
  const hide = s => (cfg.hide ? s.replace(/-?[$€£¥₹]\s?[\d,]+(\.\d+)?(Cr|[kKmMBTL])?|\b(A|US|C|S)\$\s?[\d,.]+/g, '•••') : s);
  const subject = r.type === 'digest' ? `${T.icon} ${APP_NAME} summary · ${fmtD(when, { weekday: 'short', day: 'numeric', month: 'short' })}`
    : items.length === 1 ? `${T.icon} ${hide(items[0].text).slice(0, 110)}` : `${T.icon} ${T.label}: ${items.length} items`;
  const lines = items.map(i => hide(i.text));
  const text = `${T.label}\n${T.describe(r)}\n\n${lines.map(l => (l.startsWith('  ') ? l : '• ' + l)).join('\n')}\n\nOpen ${APP_NAME}: ${link}\n\nYou set up this email in ${APP_NAME} → Settings (${freqText(r)}).`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;color:#0f172a">
    <h2 style="font-size:18px;margin:0 0 4px">${T.icon} ${esc(T.label)}</h2><p style="color:#64748b;margin:0 0 14px;font-size:13px">${esc(T.describe(r))}</p>
    <ul style="padding-left:18px;margin:0 0 16px;font-size:14px;line-height:1.5">${lines.map(l => (l.startsWith('  ') ? `<li style="list-style:none;margin-left:-4px;color:#334155">${esc(l.trim())}</li>` : `<li>${esc(l)}</li>`)).join('')}</ul>
    <p><a href="${esc(link)}" style="color:#4f46e5">Open ${esc(APP_NAME)}</a></p>
    <p style="color:#94a3b8;font-size:12px">You set up this email in ${esc(APP_NAME)} → Settings (${esc(freqText(r))}).</p></div>`;
  return { subject, text, html };
}
// every email the rules will send over the next few weeks
function mailPlan() {
  const cfg = mailCfg(), now = new Date(), end = addDays(todayDate(), MAIL_HORIZON), out = [];
  if (!cfg.enabled || !cfg.to.length) return out;
  const soon = now; // due straight away: the server's next check (every 30 s) sends it, and re-planning never pushes it back
  const push = (r, at, items, key) => {
    if (!items.length) return;
    out.push({ id: `${r.id}:${key}`.slice(0, 100), rule: r.type, at: at.toISOString(), to: cfg.to, ...mailCompose(r, items, at) });
  };
  for (const r of cfg.rules.filter(x => x.on && RULE_TYPES[x.type])) {
    const T = RULE_TYPES[r.type];
    if (r.freq === 'event') {
      if (T.dated) {
        // one email per item, sent on the day the rule first sees it (e.g. 3 days before it's due)
        for (let d = todayDate(); d <= end; d = addDays(d, 1)) {
          let at = atTime(d, r.time);
          if (at < now) { if (dayDiff(todayDate(), d) !== 0) continue; at = soon; }
          for (const f of ruleFindings(r, d)) if (!out.some(o => o.id === `${r.id}:${f.key}`.slice(0, 100))) push(r, at, [f], f.key);
        }
      } else {
        // a state (cash short, over a cap…): one email for each new situation, sent now; the server skips ids it has already sent
        const fs = ruleFindings(r, todayDate());
        if (fs.length) push(r, atTime(todayDate(), r.time) > now ? atTime(todayDate(), r.time) : soon, fs, fs.map(f => f.key).join('|').slice(0, 60));
      }
      continue;
    }
    for (let d = todayDate(); d <= end; d = addDays(d, 1)) {
      if (r.freq === 'weekly' && d.getDay() !== +r.weekday) continue;
      if (r.freq === 'monthly' && d.getDate() !== Math.min(+r.monthday || 1, daysIn(d.getFullYear(), d.getMonth()))) continue;
      const at = atTime(d, r.time); if (at < now) continue;
      push(r, at, ruleFindings(r, d), ymdKey(d));
    }
  }
  return out.sort((p, q) => p.at.localeCompare(q.at)).slice(0, 500);
}
let mailTimer = null;
function mailSyncSoon(ms = 2500) { clearTimeout(mailTimer); mailTimer = setTimeout(mailSync, ms); }
async function mailSync() {
  if (!state) return;
  const cfg = mailCfg(), items = mailPlan();
  // nothing to clear if alerts were never switched on
  if (!cfg.enabled && !cfg.to.length && !ui.mailWasOn) return;
  try {
    const r = await Store.mail('POST', 'queue', { items });
    ui.mailSync = { at: new Date(), queued: r.queued, error: null };
    ui.mailWasOn = cfg.enabled;
  } catch (e) { ui.mailSync = { at: new Date(), queued: 0, error: e.message }; }
  if (ui.page === 'settings') renderSettingsStatus();
}

function renderSettings() {
  const el = $('#tools'); if (!el || !state) return;
  const cfg = mailCfg(), ed = ui.ruleEdit;
  el.innerHTML = `<div class="lm cm st">
    <header class="lm-head"><div><h2>⚙ Settings</h2>
      <p>Email alerts: choose who gets them, what to watch for and how often. Alerts are worked out in this browser while the vault is unlocked, then queued on the Trajectory Hub server, which sends them on time even when the app is closed.</p></div></header>
    <section class="card lm-card"><div class="lm-card-h"><h3>✉️ Email alerts</h3>
        <label class="st-switch"><input type="checkbox" data-st="enabled"${cfg.enabled ? ' checked' : ''}><span></span><b>${cfg.enabled ? 'On' : 'Off'}</b></label></div>
      <div class="cm-map st-grid">
        <label class="field st-wide"><span>Send to (up to 5, comma separated)</span><input type="text" inputmode="email" autocomplete="email" data-st="to" placeholder="you@example.com" value="${esc(cfg.to.join(', '))}"></label>
        <label class="check st-check st-wide"><input type="checkbox" data-st="hide"${cfg.hide ? ' checked' : ''}> Leave dollar amounts out of emails</label>
      </div>
      <div id="stStatus" class="st-status"><p class="muted">Checking the mail server…</p></div>
      <div class="st-actions"><button type="button" class="btn ghost sm" data-st-test>✉️ Send a test email</button><button type="button" class="btn ghost sm" data-st-sync>⟳ Re-plan emails now</button></div>
      <p class="form-note">Emails are planned ${MAIL_HORIZON} days ahead each time you unlock or change something, so open Trajectory Hub at least once a month to keep them coming. Queued emails wait on this server as plain text (the rest of your data stays encrypted); tick "Leave dollar amounts out" to keep figures out of them.</p></section>
    <section class="card lm-card"><div class="lm-card-h"><h3>🔑 Vault passphrase</h3><small class="muted">${esc(APP_NAME)}</small></div>
      <form class="cm-map st-grid" data-st-pass autocomplete="off">
        <label class="field"><span>Current passphrase</span><input type="password" name="cur" autocomplete="current-password" required></label>
        <label class="field"><span>New passphrase</span><input type="password" name="next" minlength="8" autocomplete="new-password" required></label>
        <label class="field"><span>Confirm new passphrase</span><input type="password" name="again" minlength="8" autocomplete="new-password" required></label>
        <div class="st-wide st-actions"><button type="submit" class="btn primary sm">Change passphrase</button></div>
      </form>
      <p class="form-note">Changes the passphrase for this portfolio only. Your data is re-encrypted in this browser with the new passphrase, so the server never sees either one. Anyone else who opens this portfolio needs the new passphrase. Backups made before the change still need the old passphrase to restore, so make a fresh backup afterwards.</p></section>
    <section class="card lm-card"><div class="lm-card-h"><h3>Alert rules</h3><button type="button" class="btn primary sm" data-st-add>＋ Add a rule</button></div>
      ${ed ? ruleForm(ed) : ''}
      <div class="lm-table-wrap"><table class="lm-table st-rules"><thead><tr><th>On</th><th>Condition</th><th>How often</th><th></th></tr></thead><tbody>
        ${cfg.rules.map(r => { const T = RULE_TYPES[r.type]; return `<tr class="${r.on ? '' : 'off'}">
          <td><input type="checkbox" data-st-on="${r.id}"${r.on ? ' checked' : ''} aria-label="Turn ${esc(T.label)} on or off"></td>
          <td><span class="lm-name">${T.icon} ${esc(T.label)}</span><small>${esc(T.describe(r))}</small></td>
          <td>${esc(MAIL_FREQS[r.freq])}<small>${esc(freqText(r))}</small></td>
          <td class="bm-acts"><button type="button" class="btn ghost sm" data-st-preview="${r.id}" title="Preview">👁</button><button type="button" class="btn ghost sm" data-st-edit="${r.id}" aria-label="Edit">✎</button><button type="button" class="btn ghost sm danger" data-st-del="${r.id}" aria-label="Delete">✕</button></td></tr>`; }).join('') || '<tr><td colspan="4" class="muted">No rules yet.</td></tr>'}
      </tbody></table></div>
      <div id="stPreview"></div></section>
    <div class="lm-grid2">
      <section class="card lm-card"><div class="lm-card-h"><h3>Coming up</h3><small class="muted">next queued emails</small></div><div id="stUpcoming"><p class="muted">—</p></div></section>
      <section class="card lm-card"><div class="lm-card-h"><h3>Sent</h3><small class="muted">last 120 days</small></div><div id="stLog"><p class="muted">—</p></div></section>
    </div>
  </div>`;
  renderSettingsStatus(true);
}
function ruleForm(ed) {
  const T = RULE_TYPES[ed.type];
  const sel = (k, opts, v) => `<select data-rf="${k}">${opts.map(([o, l]) => `<option value="${o}"${String(v) === String(o) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<form class="st-form" data-st-form>
    <div class="cm-map">
      <label class="field"><span>Condition</span>${sel('type', Object.entries(RULE_TYPES).map(([k, t]) => [k, `${t.icon} ${t.label}`]), ed.type)}</label>
      ${'days' in T.params ? `<label class="field"><span>${ed.type === 'renewal' ? 'Days before renewal' : 'Days ahead'}</span><input type="number" min="0" max="60" data-rf="days" value="${ed.days ?? T.params.days}"></label>` : ''}
      ${'pct' in T.params ? `<label class="field"><span>Utilisation at least (%)</span><input type="number" min="1" max="100" data-rf="pct" value="${ed.pct ?? T.params.pct}"></label>` : ''}
      ${'manualOnly' in T.params ? `<label class="field"><span>Which payments</span>${sel('manualOnly', [['true', 'Only ones I pay myself'], ['false', 'All, including autopay']], !!ed.manualOnly)}</label>` : ''}
      <label class="field"><span>How often</span>${sel('freq', Object.entries(MAIL_FREQS), ed.freq)}</label>
      ${ed.freq === 'weekly' ? `<label class="field"><span>On</span>${sel('weekday', WEEKDAYS.map((w, i) => [i, w]), ed.weekday ?? 1)}</label>` : ''}
      ${ed.freq === 'monthly' ? `<label class="field"><span>Day of month</span><input type="number" min="1" max="31" data-rf="monthday" value="${ed.monthday ?? 1}"></label>` : ''}
      <label class="field"><span>At</span><input type="time" data-rf="time" value="${esc(ed.time || '08:00')}" required></label>
    </div>
    <p class="form-note">${esc(T.describe({ ...T.params, ...ed }))}. ${ed.freq === 'event' ? (T.dated ? 'One email per item, the first time it qualifies.' : 'One email when this starts, and again only if the details change.') : "Nothing is sent on a day when there's nothing to report."}</p>
    <div class="cm-imp-actions"><button type="button" class="btn ghost sm" data-st-cancel>Cancel</button><button type="submit" class="btn primary sm">${ed.id ? 'Save rule' : 'Add rule'}</button></div>
  </form>`;
}
async function renderSettingsStatus(fetchLog) {
  const box = $('#stStatus'); if (!box) return;
  const s = ui.mailSync;
  if (fetchLog || !ui.mailStatus) {
    try { ui.mailStatus = await Store.mail('GET'); } catch (e) { ui.mailStatus = { error: e.message }; }
  }
  const M = ui.mailStatus; if (!$('#stStatus')) return;
  const cfg = mailCfg();
  box.innerHTML = M.error ? `<div class="cm-fresh warn"><span>⚠️</span><div>Couldn't reach the mail service: ${esc(M.error)}</div></div>`
    : M.configured ? `<div class="cm-fresh"><span>✅</span><div>Sending through <b>${esc(M.smtp.host)}:${M.smtp.port}</b> (${esc(M.smtp.security)}) from <b>${esc(M.smtp.from)}</b>.
        ${cfg.enabled ? `${M.pending} email${M.pending === 1 ? '' : 's'} queued${M.next ? `, next ${fmtD(new Date(M.next), { weekday: 'short', day: 'numeric', month: 'short' })} at ${new Date(M.next).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}.` : 'Alerts are off.'}
        ${s ? `<small>${s.error ? `<span class="txt-bad">Last plan failed: ${esc(s.error)}</span>` : `Planned ${s.queued} at ${s.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}</small>` : ''}</div></div>`
    : `<div class="cm-fresh warn"><span>🔧</span><div><b>The server can't send email yet.</b> ${esc(M.problem || '')}
        <small>Create the settings file on the machine running the server (your SMTP provider gives you these values; for Gmail use an app password):</small>
        <pre class="st-pre">mkdir -p ~/.trajectoryhub && cat > ${esc(M.file)} &lt;&lt;'EOF'
{ "host": "smtp.example.com", "port": 587, "security": "starttls",
  "username": "you@example.com", "password": "your-app-password",
  "from": "you@example.com", "fromName": "Trajectory Hub" }
EOF
chmod 600 ${esc(M.file)}</pre><small>Then edit the file to put in your real values. No restart is needed.</small></div></div>`;
  const up = $('#stUpcoming'), log = $('#stLog');
  if (up) up.innerHTML = M.upcoming?.length ? `<ul class="st-list">${M.upcoming.map(u => `<li><span>${esc(u.subject)}</span><small>${new Date(u.at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</small></li>`).join('')}</ul>`
    : `<p class="muted">${cfg.enabled ? 'Nothing queued. Rules only send when there is something to report.' : 'Turn on email alerts to queue emails.'}</p>`;
  if (log) log.innerHTML = M.log?.length ? `<ul class="st-list">${M.log.map(l => `<li class="${l.status}"><span>${l.status === 'sent' ? '✓' : l.status === 'failed' ? '✗' : '↻'} ${esc(l.subject)}</span><small>${new Date(l.at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${esc(l.to)}${l.error ? ` · <span class="txt-bad">${esc(l.error)}</span>` : ''}</small></li>`).join('')}</ul>`
    : '<p class="muted">No emails sent yet.</p>';
}
function wireSettings() {
  const root = $('#tools'), on = () => ui.page === 'settings';
  const rerender = () => { const top = root.scrollTop; renderSettings(); root.scrollTop = top; };
  const readForm = f => {
    const ed = { ...ui.ruleEdit };
    for (const x of f.querySelectorAll('[data-rf]')) {
      const k = x.dataset.rf, v = x.value;
      ed[k] = k === 'manualOnly' ? v === 'true' : ['days', 'pct', 'weekday', 'monthday'].includes(k) ? +v : v;
    }
    return ed;
  };
  root.addEventListener('change', e => {
    if (!on()) return;
    const cfg = mailCfg(), d = e.target.dataset;
    if (d.st === 'enabled') {
      if (e.target.checked && !cfg.to.length) { e.target.checked = false; toast('Add an email address first', 'error'); $('[data-st="to"]')?.focus(); return; }
      cfg.enabled = e.target.checked; saveMailCfg();
      logActivity('✉️', `Email alerts turned ${cfg.enabled ? 'on' : 'off'}`, '#/settings'); rerender();
    } else if (d.st === 'to') {
      const list = e.target.value.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
      const bad = list.filter(x => !/^[^@\s<>,;"]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/.test(x));
      if (bad.length) return toast(`Not an email address: ${bad[0]}`, 'error');
      if (list.length > 5) return toast('Up to 5 addresses', 'error');
      cfg.to = list; if (!list.length) cfg.enabled = false; saveMailCfg(); rerender();
      toast(list.length ? 'Recipients saved' : 'Email alerts turned off (no recipients)');
    } else if (d.st === 'hide') { cfg.hide = e.target.checked; saveMailCfg(); }
    else if (d.stOn) { const r = cfg.rules.find(x => x.id === d.stOn); if (r) { r.on = e.target.checked; saveMailCfg(); rerender(); } }
    else if (d.rf && ['type', 'freq'].includes(d.rf)) {
      const ed = readForm(e.target.closest('form'));
      if (d.rf === 'type') Object.assign(ed, RULE_TYPES[ed.type].params, { type: ed.type });
      ui.ruleEdit = ed; rerender();
    }
  });
  root.addEventListener('submit', async e => {
    if (!on() || !e.target.matches('[data-st-pass]')) return;
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button');
    if (f.next.value.length < 8) return toast('Use at least 8 characters', 'error');
    if (f.next.value !== f.again.value) return toast("The new passphrases don't match", 'error');
    if (f.next.value === f.cur.value) return toast('Pick a different passphrase', 'error');
    btn.disabled = true; btn.textContent = 'Re-encrypting…';
    try {
      await writeChain;           // let pending saves finish first
      const ok = await Store.rekey(state, f.cur.value, f.next.value);
      if (!ok) { toast('The current passphrase is wrong', 'error'); f.cur.select(); return; }
      f.reset();
      logActivity('🔑', 'Changed the vault passphrase', '#/settings');
      toast('Passphrase changed. Make a fresh backup.');
    } catch (err) { toast('Could not change the passphrase: ' + err.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = 'Change passphrase'; }
  });
  root.addEventListener('submit', e => {
    if (!on() || !e.target.matches('[data-st-form]')) return;
    e.preventDefault();
    const cfg = mailCfg(), ed = readForm(e.target);
    if (!/^\d\d:\d\d$/.test(ed.time || '')) return toast('Pick a time', 'error');
    const rule = { weekday: 1, monthday: 1, ...ed, on: ed.on ?? true };
    if (rule.id) cfg.rules = cfg.rules.map(r => (r.id === rule.id ? rule : r));
    else cfg.rules.push({ ...rule, id: uid() });
    ui.ruleEdit = null; saveMailCfg();
    logActivity('✉️', `${ed.id ? 'Updated' : 'Added'} email rule "${RULE_TYPES[rule.type].label}" (${freqText(rule)})`, '#/settings');
    rerender(); toast(ed.id ? 'Rule saved' : 'Rule added');
  });
  root.addEventListener('click', async e => {
    if (!on()) return;
    if (e.target.closest('[data-st-close]')) return e.target.closest('.st-preview').remove();
    const b = e.target.closest('[data-st-add],[data-st-edit],[data-st-del],[data-st-cancel],[data-st-test],[data-st-sync],[data-st-preview]'); if (!b) return;
    const cfg = mailCfg(), d = b.dataset;
    if ('stAdd' in d) { ui.ruleEdit = { type: 'upcoming', freq: 'daily', time: '08:00', weekday: 1, monthday: 1, on: true, ...RULE_TYPES.upcoming.params }; rerender(); }
    else if (d.stEdit) { ui.ruleEdit = { ...cfg.rules.find(r => r.id === d.stEdit) }; rerender(); }
    else if ('stCancel' in d) { ui.ruleEdit = null; rerender(); }
    else if (d.stDel) {
      const r = cfg.rules.find(x => x.id === d.stDel); if (!r || !confirm(`Delete the "${RULE_TYPES[r.type].label}" rule?`)) return;
      cfg.rules = cfg.rules.filter(x => x !== r); saveMailCfg();
      logActivity('🗑️', `Deleted email rule "${RULE_TYPES[r.type].label}"`, '#/settings'); rerender();
    } else if (d.stPreview) {
      const r = cfg.rules.find(x => x.id === d.stPreview), fs = r ? ruleFindings(r, todayDate()) : [];
      const m = fs.length ? mailCompose(r, fs, new Date()) : null;
      $('#stPreview').innerHTML = `<div class="st-preview"><div class="st-preview-h"><b>Preview · if sent today</b><button type="button" class="up-close" data-st-close aria-label="Close">✕</button></div>
        ${m ? `<div class="st-subj">${esc(m.subject)}</div><pre class="st-pre">${esc(m.text)}</pre>` : '<p class="muted">Nothing to report today, so no email would be sent.</p>'}</div>`;
    } else if ('stTest' in d) {
      if (!cfg.to.length) return toast('Add an email address first', 'error');
      b.disabled = true;
      try {
        const m = mailCompose({ type: 'digest', freq: 'event', time: '08:00' }, ruleFindings({ type: 'digest' }, todayDate()), new Date());
        await Store.mail('POST', 'test', { to: cfg.to, subject: `${APP_NAME} test email`, text: 'Email alerts are working.\n\n' + m.text, html: m.html });
        toast(`Test email sent to ${cfg.to.join(', ')}`);
        logActivity('✉️', `Sent a test email to ${cfg.to.join(', ')}`, '#/settings');
      } catch (err) { toast(err.message, 'error'); }
      b.disabled = false; renderSettingsStatus(true);
    } else if ('stSync' in d) { await mailSync(); renderSettingsStatus(true); toast('Emails re-planned'); }
  });
}

const TOOLS_ALL = {
  loans: { title: 'Loan Manager', icon: '🏦', blurb: 'Track every loan in one place: balances, rates, payoff dates and the interest still to pay.' },
  cards: { title: 'Credit Card Manager', icon: '💳', blurb: 'Card balances, limits, payoff projections and spending analysis from CSV statements.' },
  bills: { title: 'Bill Manager', icon: '🧾', blurb: 'Bill costs, due dates, savings plans and payment checks from bank statements.' },
  insurance: { title: 'Insurance Manager', icon: '🛡️', blurb: 'Premiums, cover, excesses and renewal dates for every policy.' },
  super: { title: 'Superannuation Manager', icon: '🦘', blurb: 'Super balances, contribution caps and a projection to retirement.' },
  settings: { title: 'Settings', icon: '⚙', blurb: 'Email alerts and other preferences.' },
};
const TOOLS = Object.fromEntries(Object.entries(TOOLS_ALL).filter(([k]) => SUPER_ON || k !== 'super'));
function renderTool(page) {
  if (page === 'loans') return renderLoanManager();
  if (page === 'cards') return renderCardManager();
  if (page === 'bills') return renderBillManager();
  if (page === 'insurance') return renderInsuranceManager();
  if (page === 'super') return renderSuperManager();
  if (page === 'settings') return renderSettings();
  const t = TOOLS[page];
  $('#tools').innerHTML = `<div class="tool-empty">
    <div class="tool-ico" aria-hidden="true">${t.icon}</div>
    <h2>${t.title}</h2>
    <p>${t.blurb}</p>
    <span class="tool-soon">Coming soon</span>
  </div>`;
}
function route() {
  const m = location.hash.match(/^#\/master(?:\/(\w+))?/);
  const tm = location.hash.match(/^#\/(\w+)/);
  const page = m ? 'master' : tm && TOOLS[tm[1]] ? tm[1] : /^#\/money/.test(location.hash) ? 'money' : 'home';
  if (m && m[1] && MD_SECTIONS[m[1]]) ui.md = m[1];
  if (page !== ui.page || m) { ui.editing = null; ui.flowDraft = null; }
  if (page !== 'master' || (m && m[1] && m[1] !== 'bills')) ui.billDraft = null;
  if (ui.nextEdit) { ui.editing = ui.nextEdit.editing; ui.flowDraft = ui.nextEdit.flowDraft; ui.nextEdit = null; }
  // opening a section that sits inside a collapsed group expands that group
  const grp = MD_GROUPS.find(g => g.items.includes(ui.md));
  if (page === 'master' && m && m[1] && grp && mdCollapsed.has(grp.id)) { mdCollapsed.delete(grp.id); saveMdCollapsed(); }
  ui.page = page;
  document.body.classList.toggle('page-master', page === 'master');
  document.body.classList.toggle('page-home', page === 'home');
  document.body.classList.toggle('page-money', page === 'money');
  document.body.classList.toggle('page-tool', !!TOOLS[page]);
  $$('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('#mobileNav button[data-view]').forEach(b => b.classList.toggle('active', page === 'money' && document.body.classList.contains('view-' + b.dataset.view)));
  $('#actions').classList.remove('open');
  if (!state) return;
  if (page === 'master') {
    renderMaster(); $('#mdBody').scrollTop = 0;
    const ff = ui.md === 'flows' && $('#mdBody form[data-form="flow"]');
    if (ff && ui.flowDraft?.to && !ui.editing) { prefillFromTarget(ff); if (!isMobile()) { ff.elements.amount.focus(); ff.elements.amount.select(); } }
  }
  else if (page === 'home') { renderSummary(); requestAnimationFrame(() => S.resize()); }
  else if (TOOLS[page]) renderTool(page);
  else { renderPanel(); requestAnimationFrame(() => G.resize()); }
}

function renderPanel() {
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const singular = { inflows: 'inflow account', loans: 'loan', cards: 'credit card', bills: 'bill', flows: 'flow' }[ui.tab];
  $('#tabBody').innerHTML = `<div class="panel-bar"><span class="muted">Overview · add &amp; edit in Master Data</span>
      <a class="btn primary sm" href="#/master/${ui.tab}">＋ New ${singular}</a></div>${Tabs[ui.tab]('list')}`;
}

function cashFigures() {
  const invest = i => isInvestType(typeRec('inflow', i.type));
  const sum = list => list.reduce((s, x) => s + (+x || 0), 0);
  const today = todayDate();
  const { rows } = upcomingFor(today.getFullYear(), today.getMonth());
  return {
    cash: sum(state.inflows.filter(i => !invest(i)).map(i => i.balance)),
    investments: sum(state.inflows.filter(invest).map(i => i.balance)),
    reserved: sum(rows.map(r => r.amount)),
    stillDue: sum(rows.filter(r => r.date >= today).map(r => r.amount)),
    payments: rows.length,
  };
}
function renderStats() {
  const f = cashFigures();
  const month = todayDate().toLocaleDateString(undefined, { month: 'long' });
  const short = f.cash < f.stillDue;
  const chip = (label, val, cls, sub, title) =>
    `<div class="stat ${cls}" title="${esc(title)}"><span>${label}</span><b class="mono">${val}</b><small>${sub}</small></div>`;
  $('#stats').innerHTML =
    chip('Cash in Hand', money(f.cash, true), short ? 'bad' : 'good',
      short ? `${money(f.stillDue - f.cash, true)} short of what's still due` : `${money(f.cash - f.stillDue, true)} free after bills`,
      'Total current balance of your inflow accounts, excluding investment accounts') +
    chip('Reserved cash for this month', money(f.reserved, true), 'warn',
      `${money(f.stillDue, true)} still due in ${month}`,
      `All ${f.payments} loan, card and bill payments scheduled in ${month} (mortgage, cards, utilities, insurance…)`) +
    chip('Investments', money(f.investments, true), 'invest',
      `${state.inflows.filter(i => isInvestType(typeRec('inflow', i.type))).length} accounts`,
      'Total current balance of accounts whose type counts as an investment');
}

function renderLegend() {
  const used = new Map();
  state.bills.forEach(b => { const c = catOf(b); used.set(c.id, c); });
  $('#legend').innerHTML = `
    <div class="lg"><i class="lg-dot" style="--c:${INFLOW_COLOR}"></i>Inflow</div>
    <div class="lg"><i class="lg-hex" style="--c:${LOAN_COLOR}"></i>Loan</div>
    ${state.cards.length ? `<div class="lg"><i class="lg-card" style="--c:${CARD_COLOR}"></i>Credit card</div>` : ''}
    ${[...used.values()].map(c => `<div class="lg"><i class="lg-dot" style="--c:${c.color}"></i>${esc(c.name)}</div>`).join('')}
    <div class="lg lg-ring"><i class="ring-ok"></i>funded <i class="ring-partial"></i>partial <i class="ring-none"></i>unfunded</div>`;
}

function renderAll({ graph = true } = {}) {
  renderStats(); renderPanel(); renderLegend();
  if (ui.page === 'master') renderMaster();
  if (ui.page === 'home') renderSummary();
  if (ui.page === 'loans') renderLoanManager();
  if (ui.page === 'cards') renderCardManager();
  if (ui.page === 'bills') renderBillManager();
  if (ui.page === 'insurance') renderInsuranceManager();
  if (ui.page === 'super') renderSuperManager();
  if (ui.page === 'settings') renderSettings();
  renderBell();
  mailSyncSoon();
  $('#currency').value = state.settings.currency;
  if (graph) G.update();
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */
function saveItem(kind, d, form) {
  const n = v => (v === '' || v == null ? null : Math.max(0, +v));
  let doc;
  switch (kind) {
    case 'inflow': {
      doc = { name: d.name.trim(), type: d.type, institution: d.institution.trim(), accountNumber: (d.accountNumber || '').trim(), amount: n(d.amount), frequency: d.frequency, balance: n(d.balance) };
      const sup = isSuperType(typeRec('inflow', d.type));
      for (const k of ['superSalary', 'sgRate', 'sacrifice', 'personalDed', 'personal', 'carryForward', 'feeAdmin', 'adminPct', 'investPct', 'insPremium', 'returnPct', 'birthYear', 'retireAge']) doc[k] = sup ? n(d[k]) : null;
      for (const k of ['member', 'product', 'perfTest', 'payFreq']) doc[k] = sup ? (d[k] || '').trim() : '';
      doc.feePct = null;
      break;
    }
    case 'loan': doc = { name: d.name.trim(), type: d.type, lender: d.lender.trim(), accountNumber: (d.accountNumber || '').trim(), balance: n(d.balance), rate: n(d.rate), payment: n(d.payment), frequency: d.frequency, dueDay: n(d.dueDay), firstDue: d.firstDue || '', autopay: !!d.autopay, autopayFrom: d.autopay ? d.autopayFrom || '' : '', term: n(d.term) }; break;
    case 'card': doc = { name: d.name.trim(), issuer: (d.issuer || '').trim(), network: d.network || '', accountNumber: (d.accountNumber || '').trim(), creditLimit: n(d.creditLimit), balance: n(d.balance), rate: n(d.rate), payment: n(d.payment), frequency: d.frequency, dueDay: n(d.dueDay), firstDue: d.firstDue || '', autopay: !!d.autopay, autopayFrom: d.autopay ? d.autopayFrom || '' : '' }; break;
    case 'bill': doc = { name: d.name.trim(), icon: d.icon || '🧾', categoryId: d.categoryId, accountNumber: (d.accountNumber || '').trim(), amount: n(d.amount), frequency: d.frequency, dueDay: n(d.dueDay), firstDue: d.firstDue || '', autopay: !!d.autopay, autopayFrom: d.autopay ? d.autopayFrom || '' : '', matchText: (d.matchText || '').trim() };
      if (isInsCat(d.categoryId)) Object.assign(doc, { insType: d.insType || '', insurer: (d.insurer || '').trim(), cover: n(d.cover), excess: n(d.excess), renewal: d.renewal || '' });
      else Object.assign(doc, { insType: '', insurer: '', cover: null, excess: null, renewal: '' });
      break;
    case 'category': doc = { name: d.name.trim(), color: d.color, icon: d.icon || '🏷️' }; break;
    case 'inflowType': doc = { name: d.name.trim(), icon: d.icon || '💰', investment: !!d.investment }; break;
    case 'loanType': doc = { name: d.name.trim(), icon: d.icon || '📄' }; break;
    case 'frequency': {
      const perYear = Number(d.perYear);
      if (!(perYear >= 0 && perYear <= 366)) return toast('Times per year must be between 0 and 366', 'error');
      doc = { name: d.name.trim(), perYear }; break;
    }
    case 'flow':
      if (!d.to) return toast('Choose where the money goes', 'error');
      if (d.from === d.to) return toast('An account cannot flow into itself', 'error');
      doc = { from: d.from, to: d.to, amount: n(d.amount), frequency: d.frequency, note: d.note.trim() }; break;
  }
  if (!doc.name && kind !== 'flow') return toast('Name is required', 'error');
  const coll = state[COLL[kind]];
  let saved;
  if (ui.editing && ui.editing.kind === kind) {
    saved = coll.find(x => x.id === ui.editing.id);
    Object.assign(saved, doc);
  } else {
    saved = { id: uid(), createdAt: Date.now(), ...doc };
    coll.push(saved);
  }
  persist(() => Store.put(COLL[kind], saved));
  toast(ui.editing ? 'Saved' : `${cap1(KIND_LABEL[kind] || kind)} added`);
  logActivity(ui.editing ? '✏️' : '➕', `${ui.editing ? 'Updated' : 'Added'} ${KIND_LABEL[kind] || kind} ${actName(kind, saved)}`, actLink(kind));
  ui.editing = null; ui.flowDraft = null; ui.billDraft = null;
  renderAll();
  if (NODE_KINDS.includes(kind)) G.pulse(saved.id);
  if (kind === 'flow') G.pulse(saved.to);
}

const actName = (kind, x) => kind === 'flow'
  ? `${findNode(x.from)?.item.name || '?'} → ${findNode(x.to)?.item.name || '?'} (${money(x.amount)} ${freqLabel(x.frequency)})`
  : `"${x.name}"`;
const actLink = kind => (SECTION_FOR_KIND[kind] ? '#/master/' + SECTION_FOR_KIND[kind] : kind === 'flow' ? '#/master/flows' : '#/master');
function deleteItem(kind, id) {
  const coll = COLL[kind];
  const item = state[coll].find(x => x.id === id);
  if (!item) return;
  const label = kind === 'flow' ? 'this flow' : `"${item.name}"`;
  if (kind === 'frequency' && id === 'monthly') return toast('Monthly is the base frequency and cannot be deleted', 'error');
  if (['inflowType', 'loanType', 'frequency'].includes(kind)) {
    const used = masterUsage(kind, id);
    if (used) return toast(`"${item.name}" is used by ${used} record${used > 1 ? 's' : ''}. Change those first.`, 'error');
  }
  const linked = NODE_KINDS.includes(kind) ? state.flows.filter(f => f.from === id || f.to === id) : [];
  const extra = linked.length ? ` Its ${linked.length} flow${linked.length > 1 ? 's' : ''} will also be removed.` : '';
  const catNote = kind === 'category' && masterUsage('category', id) ? ` Its ${masterUsage('category', id)} bill(s) will become Uncategorized.` : '';
  if (!confirm(`Delete ${label}?${extra}${catNote}`)) return;
  state[coll] = state[coll].filter(x => x.id !== id);
  if (linked.length) {
    const ids = new Set(linked.map(f => f.id));
    state.flows = state.flows.filter(f => !ids.has(f.id));
    persist(() => Store.remove('flows', [...ids]));
  }
  if (kind === 'inflow') {
    for (const c of ['loans', 'cards', 'bills']) {
      const hit = state[c].filter(x => x.autopayFrom === id);
      hit.forEach(x => (x.autopayFrom = ''));
      if (hit.length) persist(() => Store.put(c, hit));
    }
  }
  if (kind === 'category') {
    const moved = state.bills.filter(b => b.categoryId === id);
    moved.forEach(b => (b.categoryId = ''));
    if (moved.length) persist(() => Store.put('bills', moved));
  }
  const bst = kind === 'inflow' ? (state.bankStatements || []).filter(s => s.accountId === id) : [];
  if (bst.length && confirm(`Also delete the ${bst.length} bank statement${bst.length > 1 ? 's' : ''} uploaded for this account? Cancel keeps them, unlinked.`)) {
    state.bankStatements = state.bankStatements.filter(s => s.accountId !== id);
    persist(() => Store.remove('bankStatements', bst.map(s => s.id)));
  }
  const stmts = kind === 'card' ? (state.statements || []).filter(s => s.cardId === id) : [];
  if (stmts.length && confirm(`Also delete the ${stmts.length} uploaded statement${stmts.length > 1 ? 's' : ''} for this card? Cancel keeps them, unlinked.`)) {
    state.statements = state.statements.filter(s => s.cardId !== id);
    persist(() => Store.remove('statements', stmts.map(s => s.id)));
  }
  persist(() => Store.remove(coll, id));
  if (ui.editing?.id === id) ui.editing = null;
  if (ui.selected === id) ui.selected = null;
  toast('Deleted');
  logActivity('🗑️', `Deleted ${KIND_LABEL[kind] || kind} ${actName(kind, item)}`, actLink(kind));
  renderAll();
}

function prefillFromTarget(form) {
  const to = form.elements.to.value; if (!to) return;
  const t = findNode(to); if (!t) return;
  const c = coverage(t.kind, t.item);
  const freq = t.item.frequency || 'monthly';
  const mult = freqOf(freq).mult;
  let remaining = t.kind === 'inflow' ? nodeNeed(t.kind, t.item) : Math.max(0, c.need - c.funded);
  if (ui.editing?.kind === 'flow') {
    const self = state.flows.find(f => f.id === ui.editing.id);
    if (self && self.to === to) remaining += flowMonthly(self);
  }
  const base = isDebt(t.kind) ? t.item.payment : t.item.amount;
  form.elements.frequency.value = freq;
  form.elements.amount.value = mult ? (Math.round((remaining / mult) * 100) / 100) : (base || 0);
}

async function replaceState(next, msg) {
  // the activity log and read marker belong to the vault, not to the data being swapped in
  next.activity = state?.activity || [];
  next.settings = { ...next.settings, notifSeen: state?.settings?.notifSeen || '' };
  state = next;
  ui.editing = null; ui.selected = null; ui.flowDraft = null;
  await persist(() => Store.replaceAll(state));
  renderAll();
  G.relayout(true);
  if (ui.page === 'home') S.relayout(true);
  if (msg) { toast(msg); logActivity('🔄', msg); }
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */
function selectNode(id, { openEditor = false, center = false } = {}) {
  ui.selected = id;
  $$('#tabBody .item[data-id]').forEach(el => el.classList.toggle('selected', el.dataset.id === id));
  G.setSelected(id, center);
  if (openEditor && id) openEditorFor(id);
}
function openEditorFor(id) {
  const n = findNode(id); if (!n) return;
  goMaster(SECTION_FOR_KIND[n.kind], { editing: { kind: n.kind, id } });
}
function startFlow(from, to) {
  goMaster('flows', { flowDraft: { from, to } });
}
function setPanelCollapsed(collapsed, remember = true) {
  if (isMobile()) collapsed = false;
  const was = document.body.classList.contains('panel-collapsed');
  document.body.classList.toggle('panel-collapsed', collapsed);
  const btn = $('#btnPanel');
  btn.setAttribute('aria-expanded', String(!collapsed));
  btn.title = collapsed ? 'Expand panel ( [ )' : 'Collapse panel ( [ )';
  if (remember) try { localStorage.setItem('trajectoryhub.panelCollapsed', collapsed ? '1' : '0'); } catch { /* storage unavailable */ }
  // Fallback in case the grid transition doesn't fire (e.g. reduced motion)
  if (was !== collapsed) setTimeout(() => G.resize(), 320);
}
function setView(v) {
  if (!isMobile() && v === 'manage') return;
  document.body.classList.toggle('view-map', v === 'map');
  document.body.classList.toggle('view-manage', v === 'manage');
  $$('#mobileNav button[data-view]').forEach(b => b.classList.toggle('active', ui.page === 'money' && b.dataset.view === v));
  if (v === 'map') requestAnimationFrame(() => { G.resize(); });
}

function wire() {
  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    ui.tab = b.dataset.tab; ui.editing = null; ui.flowDraft = null; renderPanel();
    setPanelCollapsed(false);
  });
  $('#btnPanel').onclick = () => setPanelCollapsed(!document.body.classList.contains('panel-collapsed'));
  document.addEventListener('keydown', e => {
    if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey || ui.page !== 'money' || document.body.classList.contains('locked')) return;
    if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
    e.preventDefault();
    setPanelCollapsed(!document.body.classList.contains('panel-collapsed'));
  });
  $('.layout').addEventListener('transitionend', e => { if (e.target === e.currentTarget && e.propertyName === 'grid-template-columns') G.resize(); });
  try { if (localStorage.getItem('trajectoryhub.panelCollapsed') === '1') setPanelCollapsed(true, false); } catch { /* storage unavailable */ }
  for (const body of [$('#tabBody'), $('#mdBody')]) {
  body.addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    saveItem(f.dataset.form, Object.fromEntries(new FormData(f)), f);
  });
  body.addEventListener('change', e => {
    const form = e.target.form;
    if (form?.dataset.form === 'flow' && e.target.name === 'to') prefillFromTarget(form);
    if (e.target.name === 'autopay') { const w = form?.querySelector('[data-autopay-from]'); if (w) w.hidden = !e.target.checked; }
    if (form?.dataset.form === 'inflow' && e.target.name === 'type') { const w = form.querySelector('[data-super-only]'); if (w) w.hidden = !isSuperType(typeRec('inflow', e.target.value)); }
    if (form?.dataset.form === 'bill' && e.target.name === 'categoryId') { const w = form.querySelector('[data-ins-only]'); if (w) w.hidden = !isInsCat(e.target.value); }
  });
  body.addEventListener('input', e => {
    if (e.target.dataset.role === 'ic-custom') {
      const p = e.target.closest('.icon-picker');
      const v = e.target.value.trim();
      if (v) { p.querySelector('input[name=icon]').value = v; $$('.ic', p).forEach(x => x.classList.remove('selected')); }
    }
  });
  body.addEventListener('click', e => {
    const a = e.target.closest('[data-action]');
    if (a) {
      const { action, kind, id } = a.dataset;
      const form = a.closest('form');
      switch (action) {
        case 'edit':
          if (ui.page === 'money') { goMaster(SECTION_FOR_KIND[kind], { editing: { kind, id } }); break; }
          ui.editing = { kind, id }; ui.flowDraft = null; renderPanel(); renderMaster(); body.scrollTop = 0;
          if (NODE_KINDS.includes(kind)) selectNode(id);
          break;
        case 'delete': deleteItem(kind, id); break;
        case 'cancel': ui.editing = null; ui.flowDraft = null; ui.billDraft = null; renderPanel(); renderMaster(); break;
        case 'restore-defaults': restoreDefaults(kind); break;
        case 'add-icon': addIcons($('.icon-add', body).value); break;
        case 'remove-icon': removeIcon(a.dataset.icon); break;
        case 'pick-icon': {
          const p = a.closest('.icon-picker');
          p.querySelector('input[name=icon]').value = a.dataset.icon;
          $$('.ic', p).forEach(x => x.classList.toggle('selected', x === a));
          break;
        }
        case 'pick-color': {
          const p = a.closest('.color-picker');
          p.querySelector('input[name=color]').value = a.dataset.color;
          $$('.sw', p).forEach(x => x.classList.toggle('selected', x === a));
          break;
        }
        case 'filter-cat': ui.billFilter = a.dataset.cat; renderPanel(); break;
        case 'match-target': prefillFromTarget(form); break;
        case 'fund': startFlow(autoFrom(findNode(id)?.item)?.id || state.inflows[0]?.id, id); break;
      }
      return;
    }
    const item = e.target.closest('.item[data-id]');
    if (item && ui.page === 'money') {
      selectNode(item.dataset.id === ui.selected ? null : item.dataset.id, { center: true });
      if (isMobile() && ui.selected) setView('map');
    }
  });
  }
  $('#mdBody').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('icon-add')) { e.preventDefault(); addIcons(e.target.value); } });
  window.addEventListener('hashchange', route);
  $('#mdNav').addEventListener('click', e => { const h = e.target.closest('.md-group-head'); if (h) toggleMdGroup(h.dataset.group); });

  $('#layoutSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-layout]'); if (!b) return;
    ui.layout = b.dataset.layout;
    $$('#layoutSeg button').forEach(x => x.classList.toggle('active', x === b));
    G.relayout(true);
  });
  $('#btnParticles').onclick = e => { ui.particles = !ui.particles; e.currentTarget.classList.toggle('active', ui.particles); G.particles(ui.particles); };
  $('#btnConnect').onclick = e => {
    ui.connect = !ui.connect; e.currentTarget.classList.toggle('active', ui.connect);
    document.body.classList.toggle('connecting', ui.connect);
    if (ui.connect) toast('Connect mode: drag from an inflow onto a loan, bill or account');
  };
  $('#btnFit').onclick = () => G.fit();
  $('#sumLayoutSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-layout]'); if (!b) return;
    ui.sumLayout = b.dataset.layout;
    $$('#sumLayoutSeg button').forEach(x => x.classList.toggle('active', x === b));
    S.relayout(true);
  });
  $('#sumExpandAll').onclick = () => { sumGroups.forEach((g, id) => ui.expanded.add(id)); S.setSelected(null); renderSummary(); S.refit(); };
  $('#sumCollapseAll').onclick = () => { ui.expanded.clear(); S.setSelected(null); renderSummary(); S.refit(); };
  $('#sumFit').onclick = () => S.fit();
  $('#upcoming').addEventListener('click', onUpcomingClick);
  wireLoanManager();
  wireCardManager();
  wireImporters();
  wireInsuranceManager();
  wireSuperManager();
  wireNotifications();
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isMobile() && ui.upDrawer && ui.page === 'home') setUpOpen(false); });
  if ('ResizeObserver' in window) {
    let ro, last = '';
    new ResizeObserver(([en]) => {
      const w = Math.round(en.contentRect.width), h = Math.round(en.contentRect.height), key = w + 'x' + h;
      if (!w || !h || key === last) return;
      last = key; clearTimeout(ro);
      ro = setTimeout(() => { if (ui.page === 'home' && state) S.resize(); }, 120);
    }).observe($('#sumStage'));
  }
  $('#btnDemo3').onclick = () => $('#btnDemo').click();
  $('#mobileNav').addEventListener('click', e => {
    const b = e.target.closest('button[data-view]'); if (!b) return;
    if (ui.page !== 'money') { history.pushState(null, '', '#/money'); route(); }
    setView(b.dataset.view);
  });
  $('#btnMenu').onclick = () => { $('#actions').classList.toggle('open'); if (!$('#notifPanel').hidden) setNotifOpen(false); };
  document.addEventListener('click', e => { if (!e.target.closest('#actions,#btnMenu')) $('#actions').classList.remove('open'); });

  $('#currency').onchange = e => {
    state.settings.currency = e.target.value;
    persist(() => Store.saveSettings(state.settings));
    logActivity('💱', `Currency changed to ${e.target.value}`);
    renderAll();
  };
  const loadDemo = async () => {
    if ((state.inflows.length || state.loans.length || state.cards.length || state.bills.length) && !confirm('Replace your current data with demo data?')) return;
    await replaceState(demoData(), 'Demo data loaded');
  };
  $('#btnDemo').onclick = loadDemo; $('#btnDemo2').onclick = loadDemo;
  $('#btnReset').onclick = async () => {
    if (!confirm('Erase all inflows, loans, bills and flows, and reset Master Data to defaults? This cannot be undone.')) return;
    await replaceState({ ...emptyState(), settings: state.settings }, 'Everything cleared');
  };
  $('#btnExport').onclick = async () => {
    const backup = await Store.exportBackup(state);
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `trajectoryhub-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Encrypted backup downloaded');
    logActivity('💾', 'Encrypted backup downloaded');
  };
  $('#fileImport').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const data = await Store.importBackup(JSON.parse(await file.text()), async () => prompt('This backup was made with a different passphrase. Enter it to restore:'));
      if (!Array.isArray(data.inflows) || !Array.isArray(data.flows)) throw new Error('Backup is missing data');
      if (!confirm('Replace your current data with this backup?')) return;
      const restored = sortByCreation({ ...emptyState(), ...data, settings: data.settings || state.settings }); migrateCards(restored);
      await replaceState(restored, 'Backup restored');
    } catch (err) { toast(err.message || 'Could not read that file', 'error'); }
  };
  $('#btnLock').onclick = () => lockVault('Vault locked');
  $('#btnSignOut').onclick = async () => {
    if (state) lockVault('Signed out');
    await fetch('api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'trajectoryhub' } }).catch(() => {});
    location.replace('/login');
  };
  wireSettings();

  // Auto-lock after 15 minutes of inactivity
  let idle;
  const bump = () => { clearTimeout(idle); idle = setTimeout(() => state && lockVault('Locked after 15 minutes of inactivity'), 15 * 60 * 1000); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, bump, { passive: true }));
  bump();

  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!isMobile()) setView('map'); if (ui.page === 'home') S.resize(); else if (ui.page === 'loans') renderLoanManager(); else if (ui.page === 'cards') renderCardManager(); else if (ui.page === 'bills') renderBillManager(); else if (ui.page === 'insurance') renderInsuranceManager(); else if (ui.page === 'super') renderSuperManager(); else G.resize(); }, 150); });
}

/* ------------------------------------------------------------------ */
/* Network graph engine (D3): home map + summary map                    */
/* ------------------------------------------------------------------ */
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const hashId = s => { let h = 5381; for (const ch of s) h = ((h << 5) + h + ch.charCodeAt(0)) | 0; return 'k' + (h >>> 0).toString(36); };

// Tooltip / info-card body for a single inflow, loan or bill node
function recordInfo(d, card, links, actions = '') {
  const it = d.item, c = d.cov;
  let rows = '';
  const acct = maskAcct(it.accountNumber) ? `<div class="tt-row"><span>Account</span><b>${esc(maskAcct(it.accountNumber))}</b></div>` : '';
  if (d.kind === 'inflow') {
    const t = typeRec('inflow', it.type);
    rows = `<div class="tt-sub">${esc(t.name)}${it.institution ? ' · ' + esc(it.institution) : ''}</div>
      ${acct}
      <div class="tt-row"><span>Receives</span><b>${money(it.amount)} ${freqLabel(it.frequency)}</b></div>
      ${it.balance ? `<div class="tt-row"><span>Balance</span><b>${money(it.balance)}</b></div>` : ''}
      <div class="tt-row"><span>Capacity</span><b>${money(c.cap)}/mo</b></div>
      <div class="tt-row"><span>Allocated</span><b class="${c.frac > 1.001 ? 'txt-bad' : ''}">${money(c.used)}/mo</b></div>
      <div class="tt-row"><span>Unallocated</span><b>${money(c.cap - c.used)}/mo</b></div>`;
  } else {
    const sub = d.kind === 'loan'
      ? `${esc(typeRec('loan', it.type).name)}${it.lender ? ' · ' + esc(it.lender) : ''}${it.autopay ? ' · autopay' + (autoFrom(it) ? ' from ' + esc(autoFrom(it).name) : '') : ''}`
      : d.kind === 'card' ? `Credit card${it.issuer ? ' · ' + esc(it.issuer) : ''}${it.autopay ? ' · autopay' + (autoFrom(it) ? ' from ' + esc(autoFrom(it).name) : '') : ''}`
      : `${catOf(it).icon} ${esc(catOf(it).name)}${it.autopay ? ' · autopay' + (autoFrom(it) ? ' from ' + esc(autoFrom(it).name) : '') : ''}`;
    rows = `<div class="tt-sub">${sub}</div>
      ${acct}
      <div class="tt-row"><span>${isDebt(d.kind) ? 'Payment' : 'Amount'}</span><b>${money(isDebt(d.kind) ? it.payment : it.amount)} ${freqLabel(it.frequency)}</b></div>
      ${d.kind === 'card' && +it.creditLimit ? `<div class="tt-row"><span>Limit</span><b>${money(it.creditLimit)} · ${((+it.balance || 0) / it.creditLimit * 100).toFixed(0)}% used</b></div>` : ''}
      ${isDebt(d.kind) && it.balance ? `<div class="tt-row"><span>Balance</span><b>${money(it.balance)}${it.rate ? ` @ ${(+it.rate).toFixed(2)}%` : ''}</b></div>` : ''}
      ${d.kind === 'loan' && payoff(it) ? `<div class="tt-row"><span>Estimate</span><b>${payoff(it)}</b></div>` : ''}
      ${it.dueDay ? `<div class="tt-row"><span>Due day</span><b>${it.dueDay}</b></div>` : ''}
      <div class="tt-row"><span>Funded</span><b class="${c.frac >= 0.995 ? 'txt-good' : 'txt-bad'}">${money(c.funded)} / ${money(c.need)} mo</b></div>`;
  }
  return infoShell(d, card, rows + linkList(d, links), actions);
}
function linkList(d, links) {
  const rows = links.filter(l => l.target.id === d.id || l.source.id === d.id).slice(0, 6).map(l => {
    const other = l.source.id === d.id ? l.target : l.source;
    return `<div class="tt-flow"><i style="--c:${other.color}"></i>${l.source.id === d.id ? '→' : '←'} ${esc(trunc(other.name, 20))}<b>${money(l.monthly)}/mo</b></div>`;
  }).join('');
  return rows ? `<div class="tt-flows">${rows}</div>` : '';
}
const infoShell = (d, card, body, actions) => `
  <div class="tt-head"><span class="tt-icon" style="--c:${d.color}">${esc(d.icon)}</span><div><div class="tt-title">${esc(d.name)}</div></div>
    ${card ? '<button class="tt-x" data-card="close" aria-label="Close">✕</button>' : ''}</div>
  ${body}${card && actions ? `<div class="tt-actions">${actions}</div>` : ''}`;

/* Graph engine: one instance per map. cfg supplies the data and the behaviour. */
function makeGraph(cfg) {
  const P = cfg.prefix;
  const svg = d3.select(cfg.svg), svgEl = svg.node(), stage = $(cfg.stage), tip = $(cfg.tip);
  const defs = svg.append('defs');
  defs.html(`
    <filter id="${P}glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="${P}pglow" x="-200%" y="-200%" width="500%" height="500%">
      <feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <radialGradient id="${P}shine" cx="35%" cy="28%" r="75%">
      <stop offset="0%" stop-color="#fff" stop-opacity=".42"/><stop offset="40%" stop-color="#fff" stop-opacity=".07"/>
      <stop offset="100%" stop-color="#fff" stop-opacity="0"/></radialGradient>`);
  const gradLayer = defs.append('g');
  const root = svg.append('g');
  const hullLayer = root.append('g').attr('class', 'hulls');
  const linkLayer = root.append('g').attr('class', 'links');
  const dashLayer = root.append('g');
  const particleLayer = root.append('g').attr('class', 'particles');
  const nodeLayer = root.append('g').attr('class', 'nodes');
  const temp = root.append('path').attr('class', 'temp-link').style('display', 'none');

  let nodes = [], links = [], particles = [], maxL = 1, layout = cfg.layout(), particlesOn = true;
  let linkSel = linkLayer.selectAll('path'), dashSel = dashLayer.selectAll('path'), nodeSel = nodeLayer.selectAll('g');
  let gradSel = gradLayer.selectAll('linearGradient'), partSel = particleLayer.selectAll('circle'), hullSel = hullLayer.selectAll('g');
  let hoverId = null, selectedId = null, cardFor = null, needFit = true;

  // a hidden map has no size; keep the zoom maths finite so a transition running as you leave the page can't produce NaN
  const zoom = d3.zoom().scaleExtent([0.12, 4]).extent(() => [[0, 0], [svgEl.clientWidth || 1, svgEl.clientHeight || 1]])
    .on('zoom', e => { if (Number.isFinite(e.transform.k) && Number.isFinite(e.transform.x) && Number.isFinite(e.transform.y)) { root.attr('transform', e.transform); placeCard(); } });
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', e => { if (e.target === svgEl) cfg.onBackground(); });

  let fitOnEnd = false;
  const sim = d3.forceSimulation().alphaDecay(0.028).velocityDecay(0.35).on('tick', ticked)
    .on('end', () => { if (fitOnEnd) { fitOnEnd = false; fit(); } });

  const world = () => {
    const w = svgEl.clientWidth || 900, h = svgEl.clientHeight || 600, portrait = h > w * 1.15;
    const perCol = ['inflow', 'loan', 'bill'].map(k => nodes.filter(n => (n.kind === 'card' ? 'loan' : n.kind) === k).length);
    const need = Math.max(...perCol, 1) * 92;
    return { W: Math.max(w, 700, portrait ? need : 0), H: Math.max(h, 560, portrait ? 0 : need), portrait };
  };
  // keeps the members of an expanded group together inside their outline
  function clusterForce(alpha) {
    const cent = new Map();
    for (const n of nodes) {
      if (!n.groupId) continue;
      const c = cent.get(n.groupId) || { x: 0, y: 0, n: 0 };
      c.x += n.x; c.y += n.y; c.n++; cent.set(n.groupId, c);
    }
    for (const n of nodes) {
      if (!n.groupId) continue;
      const c = cent.get(n.groupId);
      n.vx += (c.x / c.n - n.x) * alpha * 0.35; n.vy += (c.y / c.n - n.y) * alpha * 0.35;
    }
  }
  const arc = d3.arc();
  const circlePath = r => `M${-r},0a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  const hexPath = r => d3.range(6).map(i => { const a = Math.PI / 3 * i - Math.PI / 2; return [r * 1.08 * Math.cos(a), r * 1.08 * Math.sin(a)]; })
    .map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('') + 'Z';
  const cardPath = r => { const w = r * 1.22, h = r * 0.82, c = r * 0.24;
    return `M${-w + c},${-h}H${w - c}Q${w},${-h} ${w},${-h + c}V${h - c}Q${w},${h} ${w - c},${h}H${-w + c}Q${-w},${h} ${-w},${h - c}V${-h + c}Q${-w},${-h} ${-w + c},${-h}Z`; };
  const shape = d => (d.kind === 'loan' ? hexPath(d.r) : d.kind === 'card' ? cardPath(d.r) : circlePath(d.r));
  const ringColor = d => ({ ok: '#34d399', partial: '#fbbf24', none: '#f43f5e', over: '#f43f5e' }[statusClass(d.kind, d.frac)]);
  const hullLine = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6));

  function anchor(d) {
    const { W, H, portrait } = world();
    if (layout === 'flow') {
      const col = d.kind === 'inflow' ? 0.14 : isDebt(d.kind) ? 0.52 : 0.86;
      const cross = cfg.cross ? cfg.cross(d) : 0.5;
      return portrait ? { x: W * cross, y: H * col } : { x: W * col, y: H * cross };
    }
    return { x: W / 2, y: H / 2 };
  }

  function configure(alpha) {
    const { W, H, portrait } = world();
    const link = d3.forceLink(links).id(d => d.id);
    sim.nodes(nodes)
      .force('collide', d3.forceCollide(d => d.r + 20).strength(0.9).iterations(2))
      .force('x', null).force('y', null).force('radial', null).force('center', null);
    if (layout === 'flow') {
      link.distance(200).strength(0.02);
      sim.force('charge', d3.forceManyBody().strength(-220))
        .force('x', d3.forceX(d => anchor(d).x).strength(d => (portrait ? (d.kind === 'bill' ? 0.12 : 0.06) : 0.55)))
        .force('y', d3.forceY(d => anchor(d).y).strength(d => (portrait ? 0.55 : (d.kind === 'bill' ? 0.12 : 0.06))));
    } else if (layout === 'organic') {
      link.distance(d => 120 + d.source.r + d.target.r).strength(0.45);
      sim.force('charge', d3.forceManyBody().strength(-520))
        .force('x', d3.forceX(W / 2).strength(0.045)).force('y', d3.forceY(H / 2).strength(0.045));
    } else {
      const R = Math.min(W, H), manyIn = nodes.filter(n => n.kind === 'inflow').length > 1;
      link.distance(160).strength(0.06);
      sim.force('charge', d3.forceManyBody().strength(-180))
        .force('radial', d3.forceRadial(d => (d.kind === 'inflow' ? (manyIn ? R * 0.12 : 0) : isDebt(d.kind) ? R * 0.3 : R * 0.48), W / 2, H / 2).strength(0.8));
    }
    sim.force('link', link).force('cluster', cfg.hulls ? clusterForce : null);
    sim.alpha(alpha).restart();
  }

  function update() {
    const data = cfg.build();
    const prev = new Map(nodes.map(n => [n.id, n]));
    const maxM = d3.max(data.nodes, d => d.monthly) || 1;
    data.nodes.forEach(d => (d.r = d.group ? 24 + 26 * Math.sqrt((d.monthly || 0) / maxM) : 17 + 23 * Math.sqrt((d.monthly || 0) / maxM)));
    nodes = data.nodes.map(n => {
      const p = prev.get(n.id);
      if (p) Object.assign(n, { x: p.x, y: p.y, vx: p.vx, vy: p.vy, fx: p.fx, fy: p.fy, pinned: p.pinned });
      else {
        const from = cfg.spawnFrom && cfg.spawnFrom(n, prev);
        const a = from || anchor(n), spread = from ? 30 : 80;
        n.x = a.x + (Math.random() - 0.5) * spread; n.y = a.y + (Math.random() - 0.5) * spread;
      }
      return n;
    });
    const byId = new Map(nodes.map(n => [n.id, n]));
    const pairCount = new Map();
    links = data.links.filter(l => byId.has(l.source) && byId.has(l.target)).map(l => {
      const k = [l.source, l.target].sort().join('|');
      const idx = pairCount.get(k) || 0; pairCount.set(k, idx + 1);
      return { ...l, source: byId.get(l.source), target: byId.get(l.target), bend: idx };
    });
    maxL = d3.max(links, l => l.monthly) || 1;
    links.forEach(l => (l.w = 1.6 + 9 * Math.sqrt(l.monthly / maxL)));

    $(cfg.empty).classList.toggle('show', !nodes.length);

    gradSel = gradLayer.selectAll('linearGradient').data(links, d => d.id).join(enter => {
      const g = enter.append('linearGradient').attr('id', d => `${P}lg-${d.id}`).attr('gradientUnits', 'userSpaceOnUse');
      g.append('stop').attr('offset', '0%'); g.append('stop').attr('offset', '100%');
      return g;
    });
    gradSel.select('stop:first-child').attr('stop-color', d => d.source.color);
    gradSel.select('stop:last-child').attr('stop-color', d => d.target.color);

    linkSel = linkLayer.selectAll('path.link').data(links, d => d.id).join('path')
      .attr('class', 'link').attr('stroke', d => `url(#${P}lg-${d.id})`).attr('stroke-width', d => d.w)
      .each(function (d) { d.el = this; })
      .on('pointerenter', (e, d) => { if (e.pointerType === 'mouse') { tip.className = 'tooltip show'; tip.innerHTML = cfg.linkTip(d); moveTip(e); } })
      .on('pointermove', (e) => { if (e.pointerType === 'mouse') moveTip(e); })
      .on('pointerleave', hideTip)
      .on('click', (e, d) => { e.stopPropagation(); hideTip(); cfg.onLinkClick(d); });
    dashSel = dashLayer.selectAll('path.dash').data(links, d => d.id).join('path')
      .attr('class', 'dash').attr('stroke-width', d => Math.max(1, d.w * 0.3))
      .style('animation-duration', d => (2.4 - 1.6 * (d.monthly / maxL)).toFixed(2) + 's');

    nodeSel = nodeLayer.selectAll('g.node').data(nodes, d => d.id).join(enter => {
      const g = enter.append('g').attr('class', d => `node ${d.kind}${d.group ? ' group' : ''}`).call(drag()).style('opacity', 0);
      g.transition().duration(500).style('opacity', 1);
      g.append('circle').attr('class', 'halo').attr('filter', `url(#${P}glow)`);
      g.filter(d => d.group).append('circle').attr('class', 'cluster');
      g.filter(d => d.kind === 'inflow' && !d.group).append('circle').attr('class', 'orbit');
      g.append('path').attr('class', 'ring-bg');
      g.append('path').attr('class', 'ring');
      g.append('path').attr('class', 'body');
      g.append('path').attr('class', 'shine').attr('fill', `url(#${P}shine)`);
      g.append('text').attr('class', 'icon');
      g.append('text').attr('class', 'label');
      g.append('text').attr('class', 'amt');
      const badge = g.filter(d => d.group).append('g').attr('class', 'badge');
      badge.append('circle'); badge.append('text');
      g.on('pointerenter', (e, d) => { hoverId = d.id; highlight(); if (e.pointerType === 'mouse' && cardFor !== d.id) showTip(e, d); })
        .on('pointermove', (e, d) => { if (e.pointerType === 'mouse' && cardFor !== d.id) moveTip(e); })
        .on('pointerleave', () => { hoverId = null; highlight(); if (!cardFor) hideTip(); })
        .on('click', (e, d) => { e.stopPropagation(); if (!cardFor) hideTip(); cfg.onNodeClick(d); })
        .on('dblclick', (e, d) => { e.stopPropagation(); unpin(d); });
      return g;
    });
    nodeSel.classed('pinned', d => !!d.pinned);
    nodeSel.select('.halo').attr('r', d => d.r + 10).attr('fill', d => d.color);
    nodeSel.select('.orbit').attr('r', d => d.r + 13);
    nodeSel.select('.cluster').attr('r', d => d.r + 13).attr('stroke', d => d.color);
    nodeSel.select('.ring-bg').attr('d', d => arc({ innerRadius: d.r + 4, outerRadius: d.r + 7, startAngle: 0, endAngle: 2 * Math.PI }));
    nodeSel.select('.ring').attr('fill', ringColor)
      .attr('d', d => arc({ innerRadius: d.r + 4, outerRadius: d.r + 7, startAngle: 0, endAngle: 2 * Math.PI * Math.min(1, Math.max(d.frac, d.frac > 0 ? 0.03 : 0)) }));
    nodeSel.select('.body').attr('d', shape).attr('fill', d => d.color + (d.group ? '40' : '2e')).attr('stroke', d => d.color);
    nodeSel.select('.shine').attr('d', d => (d.kind === 'loan' ? hexPath(d.r - 1) : d.kind === 'card' ? cardPath(d.r - 1) : circlePath(d.r - 1)));
    nodeSel.select('.icon').text(d => d.icon).attr('font-size', d => Math.round(d.r * 0.9));
    nodeSel.select('.label').text(d => trunc(d.name, 24)).attr('y', d => d.r + 22);
    nodeSel.select('.amt').text(d => money(d.monthly, true) + '/mo' + (d.group ? ` · ${d.count}` : '')).attr('y', d => d.r + 36);
    nodeSel.select('.badge').attr('transform', d => `translate(${(d.r + 2) * 0.72},${-(d.r + 2) * 0.72})`);
    nodeSel.select('.badge circle').attr('r', 10).attr('stroke', d => d.color);
    nodeSel.select('.badge text').text('+');

    renderHulls();
    buildParticles();
    configure(prev.size ? 0.5 : 1);
    highlight();
    if (needFit) { needFit = false; fitOnEnd = true; setTimeout(fit, 900); }
    if (cardFor && !byId.has(cardFor)) hideCard();
    else if (cardFor) showCard(byId.get(cardFor));
  }

  /* --- expanded-group outlines (summary map) --- */
  function renderHulls() {
    const specs = cfg.hulls ? cfg.hulls(nodes) : [];
    hullSel = hullLayer.selectAll('g.hull').data(specs, d => d.id).join(enter => {
      const g = enter.append('g').attr('class', 'hull').style('opacity', 0);
      g.transition().duration(400).style('opacity', 1);
      g.append('path');
      const lab = g.append('g').attr('class', 'hull-label');
      lab.append('rect'); lab.append('text');
      g.on('click', (e, d) => { e.stopPropagation(); cfg.onHullClick && cfg.onHullClick(d); });
      return g;
    });
    hullSel.select('path').attr('fill', d => d.color).attr('stroke', d => d.color);
    hullSel.select('.hull-label').attr('color', d => d.color);
    hullSel.select('text').text(d => `${d.icon} ${trunc(d.name, 26)}  ·  ${d.members.length}  ⊖`);
    hullSel.each(function () {
      const t = d3.select(this).select('text'), w = (t.node().getComputedTextLength() || 120) + 20;
      d3.select(this).select('rect').attr('x', -w / 2).attr('y', -12).attr('width', w).attr('height', 24).attr('rx', 12);
    });
  }
  function tickHulls() {
    hullSel.each(function (h) {
      const pts = [];
      h.members.forEach(n => { for (let i = 0; i < 12; i++) { const a = (i / 12) * 2 * Math.PI; pts.push([n.x + Math.cos(a) * (n.r + 26), n.y + Math.sin(a) * (n.r + 40)]); } });
      const hull = d3.polygonHull(pts); if (!hull) return;
      const g = d3.select(this);
      g.select('path').attr('d', hullLine(hull));
      const top = d3.min(hull, p => p[1]), cx = d3.mean(h.members, n => n.x);
      g.select('.hull-label').attr('transform', `translate(${cx},${top})`);
    });
  }

  function linkPath(d) {
    const s = d.source, t = d.target;
    const dx = t.x - s.x, dy = t.y - s.y, dist = Math.hypot(dx, dy) || 1;
    const off = dist * (0.12 + 0.14 * d.bend) * (d.bend % 2 ? -1 : 1);
    const mx = (s.x + t.x) / 2 - (dy / dist) * off, my = (s.y + t.y) / 2 + (dx / dist) * off;
    return `M${s.x},${s.y}Q${mx},${my} ${t.x},${t.y}`;
  }
  function ticked() {
    linkSel.attr('d', linkPath);
    dashSel.attr('d', linkPath);
    gradSel.attr('x1', d => d.source.x).attr('y1', d => d.source.y).attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
    tickHulls();
    placeCard();
  }

  function buildParticles() {
    particles = [];
    links.forEach(l => {
      const n = Math.max(1, Math.round(1 + 4 * (l.monthly / maxL)));
      for (let i = 0; i < n; i++) particles.push({ l, t: i / n + Math.random() * 0.05, v: 0.9 + Math.random() * 0.5 });
    });
    partSel = particleLayer.selectAll('circle').data(particles).join('circle')
      .attr('r', d => Math.max(1.8, Math.min(3.6, d.l.w * 0.33)))
      .attr('fill', d => d.l.target.color).attr('filter', `url(#${P}pglow)`);
  }
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(50, now - last); last = now;
    if (particlesOn && particles.length && !document.hidden && svgEl.clientWidth) {
      partSel.each(function (p) {
        const el = p.l.el; if (!el) return;
        const len = el.getTotalLength(); if (!len) return;
        p.t = (p.t + (p.v * dt * 0.09) / len) % 1;
        const pt = el.getPointAtLength(p.t * len);
        this.setAttribute('cx', pt.x); this.setAttribute('cy', pt.y);
      });
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function highlight() {
    const id = hoverId || selectedId;
    nodeSel.classed('selected', d => d.id === selectedId);
    if (!id) {
      nodeSel.classed('dim', false); linkSel.classed('dim', false); dashSel.classed('dim', false); partSel.classed('dim', false);
      return;
    }
    const keep = new Set([id]), lk = new Set();
    links.forEach(l => { if (l.source.id === id || l.target.id === id) { keep.add(l.source.id); keep.add(l.target.id); lk.add(l.id); } });
    nodeSel.classed('dim', d => !keep.has(d.id));
    linkSel.classed('dim', d => !lk.has(d.id));
    dashSel.classed('dim', d => !lk.has(d.id));
    partSel.classed('dim', d => !lk.has(d.l.id));
  }

  /* --- tooltips & info card --- */
  function showTip(e, d) { tip.className = 'tooltip show'; tip.innerHTML = cfg.info(d, false, links); moveTip(e); }
  function moveTip(e) {
    const r = stage.getBoundingClientRect();
    let x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    if (x + tip.offsetWidth > r.width - 8) x = e.clientX - r.left - tip.offsetWidth - 16;
    if (y + tip.offsetHeight > r.height - 8) y = r.height - tip.offsetHeight - 8;
    tip.style.left = x + 'px'; tip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { if (!cardFor) tip.className = 'tooltip'; }
  function showCard(d) { cardFor = d.id; tip.className = 'tooltip show card'; tip.innerHTML = cfg.info(d, true, links); placeCard(); }
  function hideCard() { cardFor = null; tip.className = 'tooltip'; }
  function placeCard() {
    if (!cardFor || isMobile()) { if (cardFor) { tip.style.left = ''; tip.style.top = ''; } return; }
    const d = nodes.find(n => n.id === cardFor); if (!d) return;
    const t = d3.zoomTransform(svgEl), r = stage.getBoundingClientRect();
    let x = t.applyX(d.x) + d.r * t.k + 18, y = t.applyY(d.y) - 40;
    if (x + tip.offsetWidth > r.width - 8) x = t.applyX(d.x) - d.r * t.k - tip.offsetWidth - 18;
    y = Math.min(Math.max(56, y), r.height - tip.offsetHeight - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  tip.addEventListener('click', e => {
    const b = e.target.closest('[data-card]'); if (!b) return;
    const d = nodes.find(n => n.id === cardFor); if (!d) return;
    cfg.onCardAction(b.dataset.card, d, api);
  });

  /* --- drag / connect --- */
  function unpin(d) { d.fx = d.fy = null; d.pinned = false; nodeSel.classed('pinned', n => !!n.pinned); sim.alpha(0.3).restart(); }
  function drag() {
    let connecting = false, moved = false;
    return d3.drag()
      .on('start', (e, d) => {
        moved = false;
        connecting = !!cfg.onConnect && (ui.connect || e.sourceEvent.shiftKey) && d.kind === 'inflow' && !d.group;
        if (connecting) { temp.style('display', null).attr('stroke', d.color); return; }
        if (!e.active) sim.alphaTarget(0.25).restart();
        d._fx = d.fx; d._fy = d.fy; d.fx = d.x; d.fy = d.y;
      })
      .on('drag', (e, d) => {
        moved = true;
        if (connecting) {
          const tgt = hit(e.x, e.y, d);
          nodeSel.classed('drop', n => n === tgt);
          temp.attr('d', `M${d.x},${d.y}L${tgt ? tgt.x : e.x},${tgt ? tgt.y : e.y}`);
          return;
        }
        d.fx = e.x; d.fy = e.y;
      })
      .on('end', (e, d) => {
        if (connecting) {
          temp.style('display', 'none'); nodeSel.classed('drop', false);
          const tgt = hit(e.x, e.y, d);
          if (tgt) cfg.onConnect(d.id, tgt.id);
          else if (moved) toast('Drop onto a loan, bill or account to connect');
          return;
        }
        if (!e.active) sim.alphaTarget(0);
        if (moved) { d.pinned = true; nodeSel.classed('pinned', n => !!n.pinned); }
        else { d.fx = d._fx; d.fy = d._fy; }
      });
  }
  const hit = (x, y, self) => nodes.find(n => n !== self && !n.group && Math.hypot(n.x - x, n.y - y) < n.r + 14);

  function fit() {
    if (!nodes.length) return;
    const w = svgEl.clientWidth, h = svgEl.clientHeight; if (!w || !h) return;
    const pad = 70;
    const x0 = d3.min(nodes, d => d.x - d.r) - pad, x1 = d3.max(nodes, d => d.x + d.r) + pad;
    const y0 = d3.min(nodes, d => d.y - d.r) - pad, y1 = d3.max(nodes, d => d.y + d.r + 40) + pad;
    const top = 56, bottom = isMobile() ? 20 : 60;
    const k = Math.min(1.5, Math.min(w / (x1 - x0), (h - top - bottom) / (y1 - y0)));
    if (![x0, x1, y0, y1, k].every(Number.isFinite) || k <= 0) return;
    const t = d3.zoomIdentity.translate(w / 2 - (k * (x0 + x1)) / 2, top + (h - top - bottom) / 2 - (k * (y0 + y1)) / 2).scale(k);
    svg.transition().duration(750).call(zoom.transform, t);
  }

  const api = {
    update,
    fit,
    unpin,
    showCard,
    relayout(doFit) { layout = cfg.layout(); nodes.forEach(n => { n.fx = n.fy = null; n.pinned = false; }); nodeSel.classed('pinned', false); configure(1); if (doFit) { fitOnEnd = true; setTimeout(fit, 1100); } },
    resize() { if (!svgEl.clientWidth) return; configure(0.3); fitOnEnd = true; setTimeout(fit, 500); },
    refit() { fitOnEnd = true; setTimeout(fit, 700); },
    particles(on) { particlesOn = on; particleLayer.style('display', on ? null : 'none'); },
    setSelected(id, center) {
      selectedId = id; highlight();
      const d = nodes.find(n => n.id === id);
      if (d) {
        showCard(d);
        if ((center || isMobile()) && svgEl.clientWidth && Number.isFinite(d.x) && Number.isFinite(d.y)) {
          const w = svgEl.clientWidth, h = svgEl.clientHeight;
          svg.transition().duration(600).call(zoom.translateTo, d.x, d.y, isMobile() ? [w / 2, h * 0.3] : [w / 2, h / 2]);
        }
      } else hideCard();
    },
    pulse(id) {
      nodeSel.filter(d => d.id === id).classed('pulse', false).each(function () { void this.getBBox(); }).classed('pulse', true);
      setTimeout(() => nodeSel.classed('pulse', false), 1400);
    },
    reset() {
      nodes = []; links = []; particles = []; needFit = true; selectedId = null; hideCard();
      [hullLayer, linkLayer, dashLayer, particleLayer, nodeLayer, gradLayer].forEach(l => l.selectAll('*').remove());
      linkSel = linkLayer.selectAll('path'); dashSel = dashLayer.selectAll('path'); nodeSel = nodeLayer.selectAll('g');
      gradSel = gradLayer.selectAll('linearGradient'); partSel = particleLayer.selectAll('circle'); hullSel = hullLayer.selectAll('g');
    },
  };
  return api;
}

/* ---------- Home map: every inflow, loan and bill ---------- */
function homeData() {
  const M = metrics(), nodes = [];
  const push = (kind, item, color) => {
    const c = coverage(kind, item, M);
    nodes.push({ id: item.id, kind, item, color, name: item.name, icon: nodeIcon(kind, item), monthly: kind === 'inflow' ? c.cap : c.need, frac: c.frac, cov: c });
  };
  state.inflows.forEach(i => push('inflow', i, INFLOW_COLOR));
  state.loans.forEach(l => push('loan', l, LOAN_COLOR));
  state.cards.forEach(k => push('card', k, CARD_COLOR));
  state.bills.forEach(b => push('bill', b, catOf(b).color));
  const links = state.flows.map(f => ({ id: f.id, flow: f, source: f.from, target: f.to, monthly: flowMonthly(f) }));
  return { nodes, links };
}
const flowTip = d => {
  const f = d.flow;
  return `<div class="tt-title">${esc(d.source.name)} → ${esc(d.target.name)}</div>
    <div class="tt-row"><span>Amount</span><b>${money(f.amount)} ${freqLabel(f.frequency)}</b></div>
    <div class="tt-row"><span>Monthly</span><b>${money(d.monthly)}</b></div>
    ${f.note ? `<div class="tt-sub">${esc(f.note)}</div>` : ''}<div class="tt-sub">Click to edit</div>`;
};
const G = makeGraph({
  prefix: 'h', svg: '#graph', stage: '#stage', tip: '#tooltip', empty: '#empty',
  layout: () => ui.layout,
  build: homeData,
  cross: d => {
    if (isDebt(d.kind) && state.loans.length && state.cards.length) return d.kind === 'loan' ? 0.38 : 0.8;
    if (d.kind !== 'bill') return 0.5;
    const catIds = [...new Set(state.bills.map(b => catOf(b).id))];
    return (catIds.indexOf(catOf(d.item).id) + 1) / (catIds.length + 1);
  },
  info: (d, card, links) => recordInfo(d, card, links, `
    <button class="btn ghost sm" data-card="edit">✎ Edit</button>
    <button class="btn ghost sm" data-card="flow">${d.kind === 'inflow' ? '＋ Flow out' : '＋ Fund this'}</button>
    ${d.pinned ? '<button class="btn ghost sm" data-card="unpin">Unpin</button>' : ''}`),
  linkTip: flowTip,
  onNodeClick: d => selectNode(d.id),
  onBackground: () => selectNode(null),
  onLinkClick: d => goMaster('flows', { editing: { kind: 'flow', id: d.id } }),
  onConnect: (from, to) => startFlow(from, to),
  onCardAction: (act, d, api) => {
    if (act === 'close') selectNode(null);
    else if (act === 'edit') openEditorFor(d.id);
    else if (act === 'flow') (d.kind === 'inflow' ? startFlow(d.id, null) : startFlow(autoFrom(d.item)?.id || state.inflows[0]?.id, d.id));
    else if (act === 'unpin') { api.unpin(d); api.showCard(d); }
  },
});

/* ---------- Summary map: grouped by inflow type, loan type and bill category ---------- */
const groupIdOf = (kind, item) => (kind === 'bill' ? `g:bill:${catOf(item).id}` : kind === 'card' ? 'g:card:cards' : `g:${kind}:${item.type}`);
let sumGroups = new Map();
function summaryData() {
  const M = metrics();
  const groups = new Map();
  const add = (kind, item) => {
    const gid = groupIdOf(kind, item);
    let g = groups.get(gid);
    if (!g) {
      const meta = kind === 'bill' ? catOf(item) : kind === 'card' ? { name: 'Credit cards', icon: '💳' } : typeRec(kind, item.type);
      g = { id: gid, kind, key: kind === 'bill' ? catOf(item).id : kind === 'card' ? 'cards' : item.type, group: true, name: meta.name, icon: meta.icon,
        color: kind === 'bill' ? meta.color : kindColor(kind, item), members: [], cap: 0, used: 0, need: 0, funded: 0 };
      groups.set(gid, g);
    }
    const c = coverage(kind, item, M);
    g.members.push({ kind, item, c });
    if (kind === 'inflow') { g.cap += c.cap; g.used += c.used; } else { g.need += c.need; g.funded += c.need ? Math.min(c.funded, c.need) : c.funded; }
  };
  state.inflows.forEach(i => add('inflow', i));
  state.loans.forEach(l => add('loan', l));
  state.cards.forEach(k => add('card', k));
  state.bills.forEach(b => add('bill', b));
  sumGroups = groups;
  for (const id of [...ui.expanded]) if (!groups.has(id)) ui.expanded.delete(id);

  const nodes = [], home = new Map();   // record id -> node id it is drawn as
  for (const g of groups.values()) {
    if (ui.expanded.has(g.id)) {
      g.members.forEach(({ kind, item, c }) => {
        home.set(item.id, item.id);
        nodes.push({ id: item.id, kind, item, groupId: g.id, key: g.key, color: kind === 'bill' ? catOf(item).color : g.color,
          name: item.name, icon: nodeIcon(kind, item), monthly: kind === 'inflow' ? c.cap : c.need, frac: c.frac, cov: c });
      });
    } else {
      g.members.forEach(({ item }) => home.set(item.id, g.id));
      const inflow = g.kind === 'inflow';
      nodes.push({ id: g.id, kind: g.kind, group: true, key: g.key, name: g.name, icon: g.icon, color: g.color, count: g.members.length,
        monthly: inflow ? g.cap : g.need, frac: inflow ? (g.cap ? g.used / g.cap : (g.used ? 2 : 0)) : (g.need ? g.funded / g.need : 1), g });
    }
  }
  const agg = new Map();
  for (const f of state.flows) {
    const s = home.get(f.from), t = home.get(f.to);
    if (!s || !t || s === t) continue;
    const k = s + '>' + t;
    const l = agg.get(k) || { id: hashId(k), source: s, target: t, monthly: 0, flows: [] };
    l.monthly += flowMonthly(f); l.flows.push(f);
    agg.set(k, l);
  }
  return { nodes, links: [...agg.values()] };
}
function summaryCross(d) {
  const order = d.kind === 'inflow' ? state.inflowTypes.map(t => t.id).filter(id => state.inflows.some(i => i.type === id))
    : isDebt(d.kind) ? [...state.loanTypes.map(t => t.id).filter(id => state.loans.some(l => l.type === id)), ...(state.cards.length ? ['cards'] : [])]
    : [...new Set(state.bills.map(b => catOf(b).id))];
  const i = order.indexOf(d.key);
  return i < 0 ? 0.5 : (i + 1) / (order.length + 1);
}
function groupInfo(d, card, links) {
  const g = d.g, inflow = g.kind === 'inflow';
  const what = inflow ? 'Inflow account type' : g.kind === 'loan' ? 'Loan type' : g.kind === 'card' ? 'Credit cards' : 'Bill category';
  const noun = inflow ? 'account' : g.kind === 'loan' ? 'loan' : g.kind === 'card' ? 'card' : 'bill';
  const rows = `<div class="tt-sub">${what} · ${plural(g.members.length, noun)}</div>
    ${inflow ? `<div class="tt-row"><span>Capacity</span><b>${money(g.cap)}/mo</b></div>
      <div class="tt-row"><span>Allocated</span><b class="${g.used > g.cap + 0.5 ? 'txt-bad' : ''}">${money(g.used)}/mo</b></div>`
    : `<div class="tt-row"><span>Monthly need</span><b>${money(g.need)}</b></div>
      <div class="tt-row"><span>Funded</span><b class="${g.funded >= g.need - 0.5 ? 'txt-good' : 'txt-bad'}">${money(g.funded)} / ${money(g.need)}</b></div>`}
    <div class="tt-members">${g.members.slice(0, 6).map(m => `<div class="tt-flow"><i style="--c:${m.kind === 'bill' ? catOf(m.item).color : g.color}"></i>${esc(nodeIcon(m.kind, m.item))} ${esc(trunc(m.item.name, 20))}<b>${money(inflow ? m.c.cap : m.c.need)}/mo</b></div>`).join('')}
      ${g.members.length > 6 ? `<div class="tt-sub">+ ${g.members.length - 6} more</div>` : ''}</div>
    ${linkList(d, links)}<div class="tt-sub tt-hint">Click to expand</div>`;
  return infoShell(d, card, rows, '');
}
function toggleGroup(id, force) {
  const open = force ?? !ui.expanded.has(id);
  if (open) ui.expanded.add(id); else ui.expanded.delete(id);
  S.setSelected(null);
  renderSummary();
  S.refit();
}
const S = makeGraph({
  prefix: 's', svg: '#sumGraph', stage: '#sumStage', tip: '#sumTooltip', empty: '#sumEmpty',
  layout: () => ui.sumLayout,
  build: summaryData,
  cross: summaryCross,
  info: (d, card, links) => (d.group ? groupInfo(d, card, links) : recordInfo(d, card, links, `
    <button class="btn ghost sm" data-card="edit">✎ Edit</button>
    <button class="btn ghost sm" data-card="collapse">⊖ Collapse ${esc(trunc(sumGroups.get(d.groupId)?.name || 'group', 16))}</button>`)),
  linkTip: d => `<div class="tt-title">${esc(d.source.name)} → ${esc(d.target.name)}</div>
    <div class="tt-row"><span>Flows</span><b>${d.flows.length}</b></div>
    <div class="tt-row"><span>Monthly</span><b>${money(d.monthly)}</b></div>
    <div class="tt-sub">${d.source.group || d.target.group ? 'Click to expand both ends' : 'Click to edit'}</div>`,
  onNodeClick: d => (d.group ? toggleGroup(d.id, true) : S.setSelected(d.id)),
  onBackground: () => S.setSelected(null),
  onLinkClick: d => {
    if (d.source.group || d.target.group) {
      if (d.source.group) ui.expanded.add(d.source.id);
      if (d.target.group) ui.expanded.add(d.target.id);
      S.setSelected(null); renderSummary(); S.refit();
    } else if (d.flows.length === 1) goMaster('flows', { editing: { kind: 'flow', id: d.flows[0].id } });
  },
  hulls: nodes => [...ui.expanded].map(gid => {
    const g = sumGroups.get(gid), members = nodes.filter(n => n.groupId === gid);
    return g && members.length ? { id: gid, name: g.name, icon: g.icon, color: g.color, members } : null;
  }).filter(Boolean),
  onHullClick: h => toggleGroup(h.id, false),
  spawnFrom: (n, prev) => {
    if (n.groupId && prev.get(n.groupId)) return prev.get(n.groupId);
    if (n.group) {
      const ms = [...prev.values()].filter(p => p.groupId === n.id);
      if (ms.length) return { x: d3.mean(ms, p => p.x), y: d3.mean(ms, p => p.y) };
    }
    return null;
  },
  onCardAction: (act, d) => {
    if (act === 'close') S.setSelected(null);
    else if (act === 'edit') openEditorFor(d.id);
    else if (act === 'collapse') toggleGroup(d.groupId, false);
  },
});
function renderSumLegend() {
  const cats = new Map();
  state.bills.forEach(b => { const c = catOf(b); cats.set(c.id, c); });
  $('#sumLegend').innerHTML = `
    <div class="lg"><i class="lg-dot lg-group" style="--c:${INFLOW_COLOR}"></i>Inflow types</div>
    <div class="lg"><i class="lg-hex" style="--c:${LOAN_COLOR}"></i>Loan types</div>
    ${state.cards.length ? `<div class="lg"><i class="lg-card" style="--c:${CARD_COLOR}"></i>Credit cards</div>` : ''}
    ${[...cats.values()].map(c => `<div class="lg"><i class="lg-dot" style="--c:${c.color}"></i>${esc(c.name)}</div>`).join('')}
    <div class="lg lg-ring"><i class="ring-ok"></i>funded <i class="ring-partial"></i>partial <i class="ring-none"></i>unfunded</div>`;
}
function renderSummary() {
  if (!state) return;
  S.update(); renderSumLegend();
  const total = sumGroups.size, open = [...ui.expanded].length;
  $('#sumStatus').textContent = total ? `${open} of ${total} groups expanded` : '';
  renderUpcoming();
}

/* ------------------------------------------------------------------ */
/* Upcoming payments (Home)                                            */
/* ------------------------------------------------------------------ */
// dates are handled as local calendar days; 'YYYY-MM-DD' is parsed locally to avoid a UTC shift
const parseYMD = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const atDay = (y, m, day) => new Date(y, m, Math.min(Math.max(day, 1), daysIn(y, m)));
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayDiff = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
const todayDate = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };

// payment dates of a loan or bill that fall in month m of year y; null = not enough info to schedule
function occurrencesIn(item, y, m) {
  const per = freqOf(item.frequency).perYear || 0, anchor = parseYMD(item.firstDue), dd = +item.dueDay || 0;
  const start = new Date(y, m, 1), end = new Date(y, m, daysIn(y, m));
  const stepDays = per >= 365 ? 1 : per === 52 ? 7 : per === 26 ? 14 : per > 24 ? Math.round(365 / per) : 0;
  const semi = dd2 => [dd2, dd2 <= 15 ? dd2 + 15 : dd2 - 15].map(x => atDay(y, m, x));
  let out;
  if (!per) {                                   // one-time
    if (!anchor) return null;
    out = anchor >= start && anchor <= end ? [anchor] : [];
  } else if (anchor) {
    if (stepDays) {
      out = [];
      const k = Math.max(0, Math.ceil(dayDiff(anchor, start) / stepDays));
      for (let d = addDays(anchor, k * stepDays); d <= end; d = addDays(d, stepDays)) out.push(d);
    } else if (per === 24) out = semi(anchor.getDate());
    else {
      const step = Math.max(1, Math.round(12 / per));
      const diff = (y - anchor.getFullYear()) * 12 + m - anchor.getMonth();
      out = diff >= 0 && diff % step === 0 ? [atDay(y, m, anchor.getDate())] : [];
    }
    out = out.filter(d => d >= anchor);
  } else if (per === 12 && dd) out = [atDay(y, m, dd)];
  else if (per === 24 && dd) out = semi(dd);
  else if (stepDays && dd) {
    out = [];
    for (let day = ((dd - 1) % stepDays) + 1; day <= end.getDate(); day += stepDays) out.push(new Date(y, m, day));
  } else return null;
  return out.sort((p, q) => p - q);
}
function upcomingFor(y, m) {
  const rows = [], unscheduled = [];
  const add = (kind, item, amount) => {
    const occ = occurrencesIn(item, y, m);
    if (occ === null) unscheduled.push({ kind, item });
    else occ.forEach(date => rows.push({ date, kind, item, amount }));
  };
  state.loans.forEach(l => add('loan', l, +l.payment || 0));
  state.cards.filter(k => +k.payment > 0).forEach(k => add('card', k, +k.payment));
  state.bills.forEach(b => add('bill', b, +b.amount || 0));
  rows.sort((p, q) => p.date - q.date || q.amount - p.amount);
  return { rows, unscheduled };
}
const UP_KEY = 'trajectoryhub.upcomingOpen';
const upOpen = () => {
  if (isMobile()) return !!ui.upDrawer;
  try { return localStorage.getItem(UP_KEY) !== '0'; } catch { return true; }
};
function setUpOpen(open) {
  if (isMobile()) ui.upDrawer = open;
  else try { localStorage.setItem(UP_KEY, open ? '1' : '0'); } catch {}
  renderUpcoming();
}
function relDay(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
function renderUpcoming() {
  const el = $('#upcoming'); if (!el) return;
  if (!state || (!state.loans.length && !state.cards.length && !state.bills.length)) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const today = todayDate();
  const base = new Date(today.getFullYear(), today.getMonth() + ui.upOffset, 1);
  const y = base.getFullYear(), m = base.getMonth();
  const { rows: all, unscheduled } = upcomingFor(y, m);
  const autoRows = all.filter(r => r.item.autopay), manualRows = all.filter(r => !r.item.autopay);
  const rows = ui.upPay === 'auto' ? autoRows : ui.upPay === 'manual' ? manualRows : all;
  const sumOf = list => list.reduce((s, r) => s + r.amount, 0);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const left = rows.filter(r => r.date >= today);
  const leftTotal = left.reduce((s, r) => s + r.amount, 0);
  const open = upOpen();
  el.classList.toggle('collapsed', !open);
  const isNow0 = ui.upOffset === 0;
  if (!open) {
    el.innerHTML = `<button type="button" class="up-tab" data-up="toggle" aria-expanded="false" title="Show upcoming payments">
      <span class="up-tab-ico" aria-hidden="true">📅</span>
      <span class="up-tab-count">${isNow0 ? left.length : rows.length}</span>
      <span class="up-tab-label">Upcoming payments</span>
      <span class="up-tab-due">${money(isNow0 ? leftTotal : total, true)}${isNow0 ? ' due' : ''}</span>
      <span class="up-tab-chev" aria-hidden="true">«</span>
    </button>`;
    return;
  }
  const monthLabel = base.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const wd = d => d.toLocaleDateString(undefined, { weekday: 'short' });
  const row = r => {
    const { kind, item } = r, loan = kind === 'loan';
    const n = dayDiff(today, r.date), when = n < 0 ? 'past' : n === 0 ? 'today' : n <= 7 ? 'soon' : '';
    const sub = loan ? `Loan · ${esc(typeRec('loan', item.type).name)}` : kind === 'card' ? `Credit card${item.issuer ? ' · ' + esc(item.issuer) : ''}` : `Bill · ${esc(catOf(item).name)}`;
    const acct = maskAcct(item.accountNumber);
    return `<button type="button" class="up-row ${when}${item.autopay ? ' is-auto' : ' is-manual'}" data-up="row" data-id="${item.id}" title="Show on the map">
      <span class="up-date"><b>${r.date.getDate()}</b><small>${wd(r.date)}</small></span>
      <span class="item-icon${loan ? ' hex' : kind === 'card' ? ' cardi' : ''}" style="--c:${kindColor(kind, item)}">${esc(nodeIcon(kind, item))}</span>
      <span class="up-main">
        <span class="up-name"><span class="up-nm">${esc(item.name)}</span>${item.autopay
          ? `<span class="up-pay auto" title="${autoFrom(item) ? 'Paid automatically from ' + esc(autoFrom(item).name) : 'Paid automatically'}">⟳ Autopay</span>`
          : `<span class="up-pay manual${n >= 0 && n <= 7 ? ' urgent' : ''}" title="Not on autopay. Pay this one yourself">✋ Manual</span>`}</span>
        <span class="up-sub">${sub} · ${esc(freqLabel(item.frequency))}${acct ? ` · <span class="acct">${esc(acct)}</span>` : ''}${autoFrom(item) ? ` · from ${esc(autoFrom(item).name)}` : ''}</span>
      </span>
      <span class="up-amt"><b>${money(r.amount)}</b><small>${relDay(n)}</small></span>
    </button>`;
  };
  const isNow = ui.upOffset === 0, isPast = ui.upOffset < 0;
  el.innerHTML = `
    <div class="up-head">
      <div class="up-titlebar">
        <span class="up-title"><span aria-hidden="true">📅</span> Upcoming payments</span>
        <button type="button" class="up-close" data-up="toggle" aria-expanded="true" title="Collapse" aria-label="Collapse upcoming payments">»</button>
      </div>
      <div class="up-month">
        <button type="button" class="btn ghost sm" data-up="prev" aria-label="Previous month">‹</button>
        <span class="up-mlabel">${esc(monthLabel)}</span>
        <button type="button" class="btn ghost sm" data-up="next" aria-label="Next month">›</button>
        ${isNow ? '' : '<button type="button" class="btn ghost sm" data-up="now">This month</button>'}
      </div>
      <div class="seg up-filter" role="group" aria-label="Filter by autopay status">
        <button type="button" data-up="pay" data-pay="all" class="${ui.upPay === 'all' ? 'active' : ''}">All <small>${all.length}</small></button>
        <button type="button" data-up="pay" data-pay="auto" class="${ui.upPay === 'auto' ? 'active' : ''}" title="${money(sumOf(autoRows))} on autopay">⟳ Autopay <small>${autoRows.length}</small></button>
        <button type="button" data-up="pay" data-pay="manual" class="${ui.upPay === 'manual' ? 'active' : ''}" title="${money(sumOf(manualRows))} to pay manually">✋ Manual <small>${manualRows.length}</small></button>
      </div>
      <div class="up-stats">
        <span><b>${rows.length}</b> payment${rows.length === 1 ? '' : 's'}</span>
        <span>Total <b>${money(total)}</b></span>
        ${isNow ? `<span>Still due <b class="txt-warn">${money(leftTotal)}</b> <small>(${left.length})</small></span>` : ''}
        ${ui.upPay === 'all' && all.length ? `<span class="up-split"><i class="auto"></i>Autopay <b>${money(sumOf(autoRows))}</b> <i class="manual"></i>Manual <b>${money(sumOf(manualRows))}</b></span>` : ''}
      </div>
    </div>
    <div class="up-body"><div class="up-inner">
      ${rows.length
        ? `<div class="up-list">${rows.map(row).join('')}</div>`
        : `<p class="up-empty">${isPast ? 'No' : 'No'} ${ui.upPay === 'auto' ? 'autopay ' : ui.upPay === 'manual' ? 'manual ' : ''}loan or bill payments ${isPast ? 'were' : 'are'} due in ${esc(monthLabel)}.</p>`}
      ${unscheduled.length ? `<div class="up-foot">
        <span>⚠ Not scheduled — add a due day or next due date:</span>
        ${unscheduled.map(u => `<button type="button" class="chip" data-up="edit" data-id="${u.item.id}">${esc(nodeIcon(u.kind, u.item))} ${esc(u.item.name)} <small>${esc(freqLabel(u.item.frequency))}</small></button>`).join('')}
      </div>` : ''}
    </div></div>`;
}
function onUpcomingClick(e) {
  const b = e.target.closest('[data-up]'); if (!b) return;
  const act = b.dataset.up;
  if (act === 'toggle') setUpOpen(!upOpen()); else if (act === 'prev' || act === 'next' || act === 'now') {
    ui.upOffset = act === 'now' ? 0 : ui.upOffset + (act === 'next' ? 1 : -1);
    renderUpcoming();
  } else if (act === 'pay') {
    ui.upPay = b.dataset.pay; renderUpcoming();
  } else if (act === 'edit') openEditorFor(b.dataset.id);
  else if (act === 'row') {
    const n = findNode(b.dataset.id); if (!n) return;
    const gid = groupIdOf(n.kind, n.item);
    if (isMobile()) setUpOpen(false);
    $$('#upcoming .up-row').forEach(r => r.classList.toggle('active', r.dataset.id === n.item.id));
    if (ui.expanded.has(gid)) { S.setSelected(n.item.id, true); return; }
    ui.expanded.add(gid); S.setSelected(null); renderSummary();
    $$('#upcoming .up-row').forEach(r => r.classList.toggle('active', r.dataset.id === n.item.id));
    setTimeout(() => S.setSelected(n.item.id, true), 900);
  }
}

/* ------------------------------------------------------------------ */
/* Vault (create / unlock / lock)                                      */
/* ------------------------------------------------------------------ */
let vaultMode = 'unlock', vaultMigrating = false;
function showVault(mode, msg = '') {
  vaultMode = mode;
  document.body.classList.add('locked');
  const create = mode === 'create';
  $('#vaultTitle').textContent = create ? 'Create your encrypted vault' : 'Unlock your vault';
  $('#vaultDesc').innerHTML = create
    ? 'Choose a passphrase (8+ characters). It encrypts everything you enter with AES-256 before it is saved to the database. <b>It cannot be recovered</b> — if you forget it, the data is gone.'
    : (msg ? esc(msg) + '. ' : '') + (vaultMigrating
      ? 'Your data is still in this browser. Enter your passphrase once to move it, still encrypted, into the PostgreSQL database.'
      : 'Enter your passphrase to decrypt your data.');
  $('#vaultConfirmWrap').style.display = create ? '' : 'none';
  $('#vaultConfirm').required = create;
  $('#vaultPass').autocomplete = create ? 'new-password' : 'current-password';
  $('#vaultSubmit').textContent = create ? 'Create vault' : 'Unlock';
  $('#vaultWipe').style.display = create ? 'none' : '';
  $('#vaultError').textContent = '';
  $('#vaultPass').value = ''; $('#vaultConfirm').value = '';
  setTimeout(() => $('#vaultPass').focus(), 50);
}
const DEFAULT_ORDER = {
  inflowTypes: DEFAULT_INFLOW_TYPES.map(t => t[0]), loanTypes: DEFAULT_LOAN_TYPES.map(t => t[0]),
  frequencies: DEFAULT_FREQUENCIES.map(f => f[0]),
};
// Credit cards used to be loans of type "credit". Move them (same id, so flows and
// statements stay linked) into the cards collection and drop the old loan type.
function migrateCards(s) {
  s.cards ||= [];
  const old = (s.loans || []).filter(l => l.type === 'credit');
  const moved = old.map(l => ({ id: l.id, createdAt: l.createdAt, name: l.name, issuer: l.lender || '', network: '', accountNumber: l.accountNumber || '',
    creditLimit: l.creditLimit ?? null, balance: l.balance ?? null, rate: l.rate ?? null, payment: l.payment ?? null, frequency: l.frequency || 'monthly',
    dueDay: l.dueDay ?? null, firstDue: l.firstDue || '', autopay: !!l.autopay, ...(l.rateChanges ? { rateChanges: l.rateChanges } : {}) }));
  s.cards.push(...moved);
  s.loans = (s.loans || []).filter(l => l.type !== 'credit');
  const dropType = (s.loanTypes || []).some(t => t.id === 'credit') && !s.loans.some(l => l.type === 'credit');
  if (dropType) s.loanTypes = s.loanTypes.filter(t => t.id !== 'credit');
  return { moved, dropType };
}
function sortByCreation(s) {
  for (const c of ['inflows', 'loans', 'cards', 'bills', 'flows', 'categories', 'inflowTypes', 'loanTypes', 'frequencies', 'statements', 'bankStatements']) {
    if (!Array.isArray(s[c])) continue;
    const key = d => {
      if (typeof d.createdAt === 'number') return d.createdAt;
      const i = DEFAULT_ORDER[c]?.indexOf(d.id) ?? -1;
      return i >= 0 ? i : Number.MAX_SAFE_INTEGER;
    };
    s[c].sort((x, y) => key(x) - key(y));
  }
  if (Array.isArray(s.activity)) s.activity.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  return s;
}
function lockVault(msg) {
  Store.lock();
  state = null;
  ui.selected = null; ui.editing = null;
  G.reset(); S.reset(); ui.expanded.clear();
  $('#tabBody').innerHTML = ''; $('#stats').innerHTML = '';
  $('#notifPanel').hidden = true; renderBell();
  clearTimeout(mailTimer); ui.mailStatus = null; ui.mailSync = null; ui.ruleEdit = null;
  showVault('unlock', msg);
}
async function onVaultSubmit(e) {
  e.preventDefault();
  const pass = $('#vaultPass').value, btn = $('#vaultSubmit'), err = $('#vaultError');
  err.textContent = '';
  if (pass.length < 8) return (err.textContent = 'Use at least 8 characters.');
  btn.disabled = true; const label = btn.textContent; btn.textContent = 'Working…';
  try {
    if (vaultMode === 'create') {
      if (pass !== $('#vaultConfirm').value) { err.textContent = 'Passphrases do not match.'; return; }
      await Store.create(pass);
      state = emptyState();
      await Store.replaceAll(state);
    } else {
      const res = await Store.unlock(pass);
      if (!res) { err.textContent = 'Wrong passphrase.'; return; }
      vaultMigrating = false;
      if (res.migrated !== undefined) toast(`Moved ${res.migrated} encrypted records from this browser into PostgreSQL`);
      const data = await Store.loadAll();
      const base = emptyState();
      state = { ...base, ...data };
      sortByCreation(state);
      const mig = migrateCards(state);
      if (mig.moved.length || mig.dropType) {
        const docs = mig.moved, ids = mig.moved.map(c => c.id);
        persist(async () => {
          if (docs.length) await Store.put('cards', docs);       // write the new records before removing the old ones
          if (ids.length) await Store.remove('loans', ids);
          if (mig.dropType) await Store.remove('loanTypes', 'credit');
        });
        if (docs.length) toast(`Moved ${docs.length} credit card${docs.length > 1 ? 's' : ''} from Loans to Credit cards`);
        if (docs.length) logActivity('💳', `Moved ${docs.length} credit card${docs.length > 1 ? 's' : ''} from Loans to Credit cards`, '#/master/cards');
      }
      // vaults made before the Superannuation Manager get the Superannuation account type once
      if (!SUPER_ON && state.inflowTypes?.some(t => t.id === 'super') && !state.inflows.some(i => i.type === 'super')) {
        state.inflowTypes = state.inflowTypes.filter(t => t.id !== 'super');
        persist(() => Store.remove('inflowTypes', 'super'));
      }
      if (SUPER_ON && !state.settings.superType && state.inflowTypes?.length) {
        state.settings.superType = true; persist(() => Store.saveSettings(state.settings));
        if (!state.inflowTypes.some(t => t.id === 'super')) {
          const ty = { id: 'super', name: 'Superannuation', icon: '🦘', createdAt: Date.now() };
          state.inflowTypes.push(ty); persist(() => Store.put('inflowTypes', ty));
        }
      }
      for (const c of ['inflowTypes', 'loanTypes', 'frequencies']) {
        if (!state[c]?.length) { state[c] = base[c]; const docs = state[c]; persist(() => Store.put(c, docs)); }
      }
      if (!state.settings.icons?.length) { state.settings.icons = base.settings.icons; persist(() => Store.saveSettings(state.settings)); }
    }
    $('#vaultPass').value = ''; $('#vaultConfirm').value = '';
    document.body.classList.remove('locked');
    logActivity('🔓', vaultMode === 'create' ? 'Vault created' : 'Vault unlocked');
    renderAll();
    route();
    if (isMobile()) setView('map');
  } catch (ex) {
    console.error(ex); err.textContent = 'Something went wrong: ' + ex.message;
  } finally { btn.disabled = false; btn.textContent = label; }
}

/* ------------------------------------------------------------------ */
/* Demo data                                                           */
/* ------------------------------------------------------------------ */
function demoData() {
  const s = emptyState();
  const cat = n => s.categories.find(c => c.name.startsWith(n)).id;
  const I = (name, type, amount, frequency, institution = '', balance = 0) => { const o = { id: uid(), name, type, amount, frequency, institution, balance }; s.inflows.push(o); return o.id; };
  const L = (name, type, lender, balance, rate, payment, frequency, dueDay, autopay = true) => { const o = { id: uid(), name, type, lender, balance, rate, payment, frequency, dueDay, autopay, term: null }; s.loans.push(o); return o.id; };
  const B = (name, icon, c, amount, frequency, dueDay, autopay = true) => { const o = { id: uid(), name, icon, categoryId: cat(c), amount, frequency, dueDay, autopay }; s.bills.push(o); return o.id; };
  const t = todayDate();
  const ymd = (mo, day) => { const d = atDay(t.getFullYear(), t.getMonth() + mo, day); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const due = (id, date) => (s.bills.find(b => b.id === id).firstDue = date);
  const F = (from, to, amount, frequency = 'monthly', note = '') => s.flows.push({ id: uid(), from, to, amount, frequency, note });

  const pay = I('Day Job Payroll', 'salary', 3200, 'biweekly', 'Employer direct deposit');
  const chk = I('Main Checking', 'checking', 0, 'monthly', 'Local Credit Union', 8450);
  const sav = I('High-Yield Savings', 'savings', 45, 'monthly', 'Online bank', 21800);
  I('Index Fund Brokerage', 'investment', 85, 'monthly', 'Brokerage', 64300);
  if (SUPER_ON) {
    const sup = I('Super Fund', 'super', 0, 'monthly', 'Industry fund · Balanced', 118500);
    const psup = I('Partner Super', 'super', 0, 'monthly', 'Retail fund · Growth', 46200);
    Object.assign(s.inflows.find(i => i.id === sup), { member: 'Alex', product: 'mysuper', perfTest: 'pass', payFreq: 'fortnightly', superSalary: 98000, sgRate: 12, sacrifice: 4000, personalDed: 0, personal: 0, carryForward: 0,
      feeAdmin: 52, adminPct: 0.10, investPct: 0.55, insPremium: 610, returnPct: 7.2, birthYear: t.getFullYear() - 38, retireAge: 67 });
    Object.assign(s.inflows.find(i => i.id === psup), { member: 'Sam', product: 'choice', perfTest: '', payFreq: 'monthly', superSalary: 54000, sgRate: 12, sacrifice: 0, personalDed: 0, personal: 1000, carryForward: 6500,
      feeAdmin: 78, adminPct: 0.25, investPct: 0.85, insPremium: 340, returnPct: 7.0, birthYear: t.getFullYear() - 35, retireAge: 65 });
    const osup = I('Old Employer Super', 'super', 0, 'monthly', 'Retail fund · Balanced', 8400);
    Object.assign(s.inflows.find(i => i.id === osup), { member: 'Sam', product: 'mysuper', perfTest: 'fail', feeAdmin: 91, adminPct: 0.3, investPct: 0.9, insPremium: 180, returnPct: 6.2, birthYear: t.getFullYear() - 35, retireAge: 65 });
  }
  const fre = I('Freelance Design', 'freelance', 1400, 'monthly');
  const rent = I('Maple St Rental', 'rental', 1950, 'monthly');

  const mort = L('Home Mortgage', 'mortgage', 'Northstar Bank', 312000, 6.25, 2150, 'monthly', 1);
  const car = L('Car Loan', 'auto', 'Credit Union', 18400, 5.9, 465, 'monthly', 15);
  const stu = L('Grad School Loan', 'student', 'Federal servicer', 27500, 4.5, 310, 'monthly', 20);
  const C = (name, issuer, network, creditLimit, balance, rate, payment, dueDay, autopay) => { const o = { id: uid(), name, issuer, network, accountNumber: '', creditLimit, balance, rate, payment, frequency: 'monthly', dueDay, firstDue: '', autopay }; s.cards.push(o); return o.id; };
  const cc = C('Rewards Card', 'Card issuer', 'Visa', 10000, 3200, 22.9, 250, 25, false);
  const tcard = C('Travel Card', 'Harbor Bank', 'Mastercard', 6000, 1450, 20.99, 120, 10, true);
  const rmort = L('Maple St Mortgage', 'mortgage', 'Harbor Bank', 168000, 5.1, 1240, 'monthly', 5);

  const elec = B('Electricity', '💡', 'Utilities', 140, 'monthly', 12);
  const water = B('Water & Sewer', '💧', 'Utilities', 130, 'bimonthly', 18);
  const net = B('Home Internet', '🌐', 'Phone', 75, 'monthly', 8);
  const mob = B('Mobile Plan', '📱', 'Phone', 95, 'monthly', 22);
  const tv = B('Streaming Bundle', '📺', 'Subscriptions', 32, 'monthly', 3);
  const music = B('Music Streaming', '🎵', 'Subscriptions', 11, 'monthly', 9);
  const ains = B('Car Insurance', '🛡️', 'Insurance', 780, 'semiannual', 1);
  const hins = B('Home Insurance', '🛡️', 'Insurance', 1450, 'annual', 1);
  const groc = B('Groceries', '🛒', 'Food', 180, 'weekly', null, false);
  const gym = B('Gym Membership', '🏋️', 'Health', 45, 'monthly', 1);
  const day = B('Daycare', '👶', 'Education', 1100, 'monthly', 1);
  const tax = B('Property Tax', '🏛️', 'Taxes', 4800, 'annual', 30, false);
  const fuel = B('Fuel', '⛽', 'Transportation', 60, 'weekly', null, false);
  const hlth = B('Health Insurance', '🩺', 'Insurance', 268, 'monthly', 15);
  const life = B('Life Insurance', '🕊️', 'Insurance', 46, 'monthly', 20);
  const pol = (id, o) => Object.assign(s.bills.find(b => b.id === id), o);
  pol(ains, { insType: 'car', insurer: 'SafeDrive', cover: 32000, excess: 800, renewal: ymd(6, 1), accountNumber: 'SD-4471902' });
  pol(hins, { insType: 'home', insurer: 'HomeSafe', cover: 720000, excess: 1000, accountNumber: 'HS-88310' });
  pol(hlth, { insType: 'health', insurer: 'Harbour Health', cover: null, excess: 500, renewal: ymd(1, 1), accountNumber: 'HH-20577' });
  pol(life, { insType: 'life', insurer: 'Everguard Life', cover: 850000, excess: null, renewal: ymd(5, 20), accountNumber: 'EG-9031' });

  due(water, ymd(0, 18)); due(ains, ymd(0, 1)); due(hins, ymd(2, 1)); due(tax, ymd(0, 28)); due(groc, ymd(0, 5)); due(fuel, ymd(0, 3));

  F(pay, chk, 6900, 'monthly', 'Direct deposit');
  F(chk, mort, 2150); F(chk, car, 465); F(chk, elec, 140); F(chk, water, 130, 'bimonthly');
  F(chk, net, 75); F(chk, mob, 95); F(chk, groc, 180, 'weekly'); F(chk, day, 1100);
  F(chk, hins, 1450, 'annual'); F(chk, sav, 500, 'monthly', 'Emergency fund');
  F(fre, stu, 310); F(fre, cc, 250); F(fre, tv, 32); F(fre, music, 11); F(fre, gym, 45); F(fre, fuel, 40, 'weekly');
  F(rent, rmort, 1240); F(rent, ains, 780, 'semiannual');
  F(sav, tax, 200, 'monthly', 'Partial — saving up');
  F(chk, tcard, 120); F(chk, hlth, 268); F(chk, life, 46);
  // autopays come out of the account whose flow funds them (else the main checking account)
  for (const c of ['loans', 'cards', 'bills']) for (const x of s[c]) if (x.autopay) x.autopayFrom = s.flows.find(f => f.to === x.id)?.from || chk;
  const t0 = Date.now();
  ['inflows', 'loans', 'cards', 'bills', 'flows'].forEach(c => s[c].forEach((d, i) => (d.createdAt = t0 + i)));
  s.statements = demoStatements(cc, tcard);
  s.bankStatements = [demoBankStatement(s, chk)];
  return s;
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
async function boot() {
  $('#vaultForm').addEventListener('submit', onVaultSubmit);
  $('#vaultWipe').onclick = async () => {
    if (!confirm('Erase the encrypted vault and ALL its data from the PostgreSQL database? This cannot be undone.')) return;
    try {
      await Store.destroy();
      vaultMigrating = false;
      await Store.init();
      showVault('create');
      toast('Vault erased');
    } catch (e) {
      $('#vaultError').textContent = e.status === 401 || e.status === 403
        ? 'The vault can only be erased without its passphrase from the server machine itself.'
        : 'Could not erase: ' + e.message;
    }
  };
  if (!Store.supported() || !window.isSecureContext) {
    showVault('unlock');
    $('#vaultError').textContent = 'This browser cannot encrypt data here. Open the site over https:// or http://localhost.';
    $('#vaultSubmit').disabled = true;
    return;
  }
  document.title = `${APP_NAME} — Cash Flow Network`;
  $('.brand h1').textContent = REGION === 'IN' ? 'Trajectory Hub · India' : 'Trajectory Hub · Australia';
  document.body.dataset.region = REGION;
  if (!SUPER_ON) { $$('[href="#/super"]').forEach(a => a.remove()); delete RULE_TYPES.superCap; }
  $('#vaultTitle').insertAdjacentHTML('beforebegin', `<span class="vault-region">${REGION === 'IN' ? '🇮🇳 India portfolio' : '🇦🇺 Australia portfolio'}</span>`);
  wire();
  try {
    const { hasVault, migrating } = await Store.init();
    vaultMigrating = migrating;
    showVault(hasVault ? 'unlock' : 'create');
  } catch (e) {
    showVault('unlock');
    $('#vaultError').textContent = 'Could not open the database: ' + e.message;
    $('#vaultSubmit').disabled = true;
  }
}
boot();
})();
