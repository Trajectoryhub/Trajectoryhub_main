/* Trajectory Hub — cash-flow network
 * Data lives in PostgreSQL behind server.py. Every document is encrypted in the
 * browser with AES-256-GCM (key derived from the user's passphrase) before it is
 * sent, so the database only ever holds ciphertext. */
(() => {
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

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
  ['gift', 'Gifts / Support', '🎁'], ['other', 'Other', '💰'],
];
// inflow types whose account balances count as Investments (until the user sets the flag themselves)
const INVEST_TYPES = new Set(['investment', 'pension']);
const isInvestType = t => (typeof t?.investment === 'boolean' ? t.investment : INVEST_TYPES.has(t?.id));
const DEFAULT_LOAN_TYPES = [
  ['mortgage', 'Mortgage', '🏠'], ['auto', 'Auto Loan', '🚗'], ['student', 'Student Loan', '🎓'],
  ['personal', 'Personal Loan', '💵'], ['credit', 'Credit Card', '💳'], ['heloc', 'HELOC', '🏡'],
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
const INFLOW_COLOR = '#34d399', LOAN_COLOR = '#fb7185';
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
  inflows: [], loans: [], bills: [], flows: [],
  categories: defaultCategories(), inflowTypes: seedTypes(DEFAULT_INFLOW_TYPES), loanTypes: seedTypes(DEFAULT_LOAN_TYPES),
  frequencies: seedFrequencies(), settings: { currency: 'AUD', icons: [...DEFAULT_ICONS] },
});
const COLL = { inflow: 'inflows', loan: 'loans', bill: 'bills', category: 'categories', flow: 'flows',
  inflowType: 'inflowTypes', loanType: 'loanTypes', frequency: 'frequencies' };
const NODE_KINDS = ['inflow', 'loan', 'bill'];
const MASTER_COLLS = ['categories', 'inflowTypes', 'loanTypes', 'frequencies'];
const KIND_LABEL = { inflow: 'inflow', loan: 'loan', bill: 'bill', category: 'category', flow: 'flow',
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
  const COLLECTIONS = ['inflows', 'loans', 'bills', 'categories', 'flows', 'inflowTypes', 'loanTypes', 'frequencies'];
  const te = new TextEncoder(), td = new TextDecoder();
  let key = null, token = null, meta = null, legacy = null, preload = null;

  const b64 = buf => {
    const bytes = new Uint8Array(buf); let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function api(method, path, body) {
    const headers = { 'X-Requested-With': 'trajectoryhub' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetch('api/' + path, { method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw Object.assign(new Error('Cannot reach the Trajectory Hub server'), { status: 0 }); }
    const out = await r.json().catch(() => ({}));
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
    if (!window.indexedDB) return null;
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
      try { data = await api('GET', 'data'); }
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
      out.settings = data.settings ? await open_(key, data.settings, 'meta:settings') : { currency: 'AUD' };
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
  const cur = state?.settings?.currency || 'AUD';
  const k = cur + (compact ? 'c' : '') + (Math.abs(v) >= 1000 ? 'big' : '');
  fmtCache[k] ||= new Intl.NumberFormat(undefined, {
    style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: compact || Math.abs(v) >= 1000 ? 0 : 2,
    notation: compact && Math.abs(v) >= 10000 ? 'compact' : 'standard',
  });
  return fmtCache[k].format(v || 0);
}
const freqLabel = f => freqOf(f).label.toLowerCase();
const catOf = b => state.categories.find(c => c.id === b.categoryId) || UNCAT;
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
  if (kind === 'loan') return toMonthly(item.payment, item.frequency);
  return toMonthly(item.amount, item.frequency);
}
function nodeIcon(kind, item) {
  if (kind === 'inflow' || kind === 'loan') return typeRec(kind, item.type).icon;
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
    ${e.id ? '<button class="btn ghost" type="button" data-action="cancel">Cancel</button>' : ''}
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
      <label class="check"><input type="checkbox" name="autopay"${e.autopay ? ' checked' : ''}> Autopay enabled</label>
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
          <div class="item-name">${esc(l.name)} ${l.autopay ? '<span class="tag">autopay</span>' : ''}</div>
          <div class="item-sub">${esc(t.name)}${l.lender ? ' · ' + esc(l.lender) : ''}${acctTag(l.accountNumber)} · ${money(l.payment)} ${freqLabel(l.frequency)}</div>
          <div class="item-sub mono">${l.balance ? money(l.balance) + ' owed' : ''}${l.rate ? ` @ ${(+l.rate).toFixed(2)}%` : ''}${payoff(l) ? ' · ' + payoff(l) : ''}</div>
          ${bar(c.frac, statusClass('loan', c.frac))}
          <div class="item-sub mono">${money(c.funded)} of ${money(c.need)}/mo funded</div>
        </div>${itemActions('loan', l.id)}</div>`;
    }).join('') || emptyList('No loans yet.')}</div>`;
  },

  bills(part = 'list') {
    const e = editingItem('bill'), M = metrics();
    const cats = [...state.categories];
    const usedUncat = state.bills.some(b => !state.categories.find(c => c.id === b.categoryId));
    const filtered = state.bills.filter(b => ui.billFilter === 'all' || (b.categoryId || '') === ui.billFilter || (ui.billFilter === '' && catOf(b) === UNCAT));
    const form = `
    <form class="card form" data-form="bill">
      <div class="card-title">${e.id ? 'Edit bill' : 'New bill'}</div>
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
      <label class="check"><input type="checkbox" name="autopay"${e.autopay ? ' checked' : ''}> Autopay enabled</label>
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
          <div class="item-name">${esc(b.name)} ${b.autopay ? '<span class="tag">autopay</span>' : ''}</div>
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
      ['Bills', state.bills.map(b => opt(b.id, `${nodeIcon('bill', b)}  ${b.name}`, to))],
      ['Transfer to inflow account', state.inflows.map(i => opt(i.id, `${nodeIcon('inflow', i)}  ${i.name}`, to))],
    ].filter(g => g[1].length);
    const unfunded = [...state.loans.map(l => ['loan', l]), ...state.bills.map(b => ['bill', b])]
      .map(([k, it]) => ({ k, it, c: coverage(k, it, M) })).filter(x => x.c.need > 0 && x.c.frac < 0.995);
    const bySource = state.inflows.map(i => ({ i, flows: state.flows.filter(f => f.from === i.id) })).filter(g => g.flows.length);
    const canFlow = state.inflows.length && (state.loans.length + state.bills.length + state.inflows.length > 1);
    const form = canFlow ? `
    <form class="card form" data-form="flow">
      <div class="card-title">${e.id ? 'Edit flow' : 'New flow'}</div>
      <div class="flow-pick">
        ${field('From (inflow)', `<select name="from" required>${state.inflows.map(i => opt(i.id, `${nodeIcon('inflow', i)}  ${i.name}`, from)).join('')}</select>`)}
        <div class="flow-arrow">→</div>
        ${field('To', `<select name="to" required><option value="" disabled${to ? '' : ' selected'}>Choose a loan or bill…</option>${groups.map(([g, o]) => `<optgroup label="${g}">${o.join('')}</optgroup>`).join('')}</select>`)}
      </div>
      <div class="row">
        ${field('Amount', num('amount', e.amount ?? draft.amount, 'required'))}
        ${field('Frequency', freqSelect('frequency', e.frequency || draft.frequency))}
      </div>
      <button type="button" class="btn ghost sm" data-action="match-target">↺ Match what the target still needs</button>
      ${field('Note', `<input name="note" maxlength="80" placeholder="optional" value="${esc(e.note)}">`)}
      ${formButtons(e, 'flow')}
    </form>` : `<div class="card info">Add at least one <b>inflow account</b> and one <b>loan or bill</b> to start creating flows.</div>`;
    if (part === 'form') return form;
    return `
    ${unfunded.length ? `
      <div class="list-head">Needs funding <span class="bad">${unfunded.length}</span></div>
      <div class="list compact">${unfunded.map(({ k, it, c }) => `
        <div class="item" data-id="${it.id}">
          <div class="item-icon${k === 'loan' ? ' hex' : ''}" style="--c:${k === 'loan' ? LOAN_COLOR : catOf(it).color}">${esc(nodeIcon(k, it))}</div>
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
          const color = t.kind === 'loan' ? LOAN_COLOR : t.kind === 'inflow' ? INFLOW_COLOR : catOf(t.item).color;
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
  if (kind === 'frequency') return [...state.inflows, ...state.loans, ...state.bills, ...state.flows].filter(x => x.frequency === id).length;
  return 0;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const usageText = (n, w) => (n ? `Used by ${plural(n, w)}` : '<span class="muted">Not in use</span>');

const MD_SECTIONS = {
  inflows: { title: 'Inflow accounts', icon: '💼', desc: 'Income sources and bank accounts that money flows out of.', count: () => state.inflows.length },
  loans: { title: 'Loans', icon: '🏠', desc: 'Every loan you are paying off, with its balance, rate and payment schedule.', count: () => state.loans.length },
  bills: { title: 'Bills', icon: '🧾', desc: 'Recurring and one-time bills, grouped by category.', count: () => state.bills.length },
  flows: { title: 'Flows', icon: '⇢', desc: 'Connect inflow accounts to the loans, bills and accounts they pay for.', count: () => state.flows.length },
  categories: { title: 'Bill categories', icon: '🏷️', desc: 'Group bills and colour them on the network map.', count: () => state.categories.length },
  inflowTypes: { title: 'Inflow account types', icon: '🏦', desc: 'The kinds of income and bank accounts you can add.', count: () => state.inflowTypes.length },
  loanTypes: { title: 'Loan types', icon: '💳', desc: 'The kinds of loans you can track.', count: () => state.loanTypes.length },
  frequencies: { title: 'Frequencies', icon: '🔁', desc: 'How often money moves. “Times per year” converts every amount to a monthly figure.', count: () => state.frequencies.length },
  icons: { title: 'Icon library', icon: '😀', desc: 'Emoji offered in the icon pickers for bills, categories and types.', count: () => iconLib().length },
};

const MD_GROUPS = [
  { id: 'records', title: 'Records', items: ['inflows', 'loans', 'bills', 'flows'] },
  { id: 'reference', title: 'Reference Data', items: ['categories', 'inflowTypes', 'loanTypes', 'frequencies', 'icons'] },
];
const SECTION_FOR_KIND = { inflow: 'inflows', loan: 'loans', bill: 'bills', flow: 'flows', category: 'categories',
  inflowType: 'inflowTypes', loanType: 'loanTypes', frequency: 'frequencies' };
const recordSection = name => `<div class="md-grid"><div class="md-form">${Tabs[name]('form')}</div><div class="md-records">${Tabs[name]('list')}</div></div>`;
const mdCollapsed = new Set((() => { try { return JSON.parse(localStorage.getItem('trajectoryhub.mdGroups') || '[]'); } catch { return []; } })());
function saveMdCollapsed() { try { localStorage.setItem('trajectoryhub.mdGroups', JSON.stringify([...mdCollapsed])); } catch { /* storage unavailable */ } }

const MD = {
  inflows: () => recordSection('inflows'),
  loans: () => recordSection('loans'),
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
// task bar tools (placeholders for now)
const TOOLS = {
  loans: { title: 'Loan Manager', icon: '🏦', blurb: 'Track every loan in one place: balances, rates, payoff dates and the interest still to pay.' },
  stocks: { title: 'Stocks', icon: '📈', blurb: 'Follow your share holdings, their value and gains alongside the rest of your money.' },
  cards: { title: 'Credit Card Manager', icon: '💳', blurb: 'See each card\'s balance, limit, utilisation and due dates at a glance.' },
};
function renderTool(page) {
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
  const singular = { inflows: 'inflow account', loans: 'loan', bills: 'bill', flows: 'flow' }[ui.tab];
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
      `All ${f.payments} loan and bill payments scheduled in ${month} (mortgage, utilities, insurance…)`) +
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
    ${[...used.values()].map(c => `<div class="lg"><i class="lg-dot" style="--c:${c.color}"></i>${esc(c.name)}</div>`).join('')}
    <div class="lg lg-ring"><i class="ring-ok"></i>funded <i class="ring-partial"></i>partial <i class="ring-none"></i>unfunded</div>`;
}

function renderAll({ graph = true } = {}) {
  renderStats(); renderPanel(); renderLegend();
  if (ui.page === 'master') renderMaster();
  if (ui.page === 'home') renderSummary();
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
    case 'inflow': doc = { name: d.name.trim(), type: d.type, institution: d.institution.trim(), accountNumber: (d.accountNumber || '').trim(), amount: n(d.amount), frequency: d.frequency, balance: n(d.balance) }; break;
    case 'loan': doc = { name: d.name.trim(), type: d.type, lender: d.lender.trim(), accountNumber: (d.accountNumber || '').trim(), balance: n(d.balance), rate: n(d.rate), payment: n(d.payment), frequency: d.frequency, dueDay: n(d.dueDay), firstDue: d.firstDue || '', autopay: !!d.autopay, term: n(d.term) }; break;
    case 'bill': doc = { name: d.name.trim(), icon: d.icon || '🧾', categoryId: d.categoryId, accountNumber: (d.accountNumber || '').trim(), amount: n(d.amount), frequency: d.frequency, dueDay: n(d.dueDay), firstDue: d.firstDue || '', autopay: !!d.autopay }; break;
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
  ui.editing = null; ui.flowDraft = null;
  renderAll();
  if (NODE_KINDS.includes(kind)) G.pulse(saved.id);
  if (kind === 'flow') G.pulse(saved.to);
}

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
  if (kind === 'category') {
    const moved = state.bills.filter(b => b.categoryId === id);
    moved.forEach(b => (b.categoryId = ''));
    if (moved.length) persist(() => Store.put('bills', moved));
  }
  persist(() => Store.remove(coll, id));
  if (ui.editing?.id === id) ui.editing = null;
  if (ui.selected === id) ui.selected = null;
  toast('Deleted');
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
  const base = t.kind === 'loan' ? t.item.payment : t.item.amount;
  form.elements.frequency.value = freq;
  form.elements.amount.value = mult ? (Math.round((remaining / mult) * 100) / 100) : (base || 0);
}

async function replaceState(next, msg) {
  state = next;
  ui.editing = null; ui.selected = null; ui.flowDraft = null;
  await persist(() => Store.replaceAll(state));
  renderAll();
  G.relayout(true);
  if (ui.page === 'home') S.relayout(true);
  if (msg) toast(msg);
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
        case 'cancel': ui.editing = null; ui.flowDraft = null; renderPanel(); renderMaster(); break;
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
        case 'fund': startFlow(state.inflows[0]?.id, id); break;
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
  $('#btnMenu').onclick = () => $('#actions').classList.toggle('open');
  document.addEventListener('click', e => { if (!e.target.closest('#actions,#btnMenu')) $('#actions').classList.remove('open'); });

  $('#currency').onchange = e => {
    state.settings.currency = e.target.value;
    persist(() => Store.saveSettings(state.settings));
    renderAll();
  };
  const loadDemo = async () => {
    if ((state.inflows.length || state.loans.length || state.bills.length) && !confirm('Replace your current data with demo data?')) return;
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
  };
  $('#fileImport').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const data = await Store.importBackup(JSON.parse(await file.text()), async () => prompt('This backup was made with a different passphrase. Enter it to restore:'));
      if (!Array.isArray(data.inflows) || !Array.isArray(data.flows)) throw new Error('Backup is missing data');
      if (!confirm('Replace your current data with this backup?')) return;
      await replaceState(sortByCreation({ ...emptyState(), ...data, settings: data.settings || state.settings }), 'Backup restored');
    } catch (err) { toast(err.message || 'Could not read that file', 'error'); }
  };
  $('#btnLock').onclick = () => lockVault('Vault locked');

  // Auto-lock after 15 minutes of inactivity
  let idle;
  const bump = () => { clearTimeout(idle); idle = setTimeout(() => state && lockVault('Locked after 15 minutes of inactivity'), 15 * 60 * 1000); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, bump, { passive: true }));
  bump();

  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!isMobile()) setView('map'); if (ui.page === 'home') S.resize(); else G.resize(); }, 150); });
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
      ? `${esc(typeRec('loan', it.type).name)}${it.lender ? ' · ' + esc(it.lender) : ''}${it.autopay ? ' · autopay' : ''}`
      : `${catOf(it).icon} ${esc(catOf(it).name)}${it.autopay ? ' · autopay' : ''}`;
    rows = `<div class="tt-sub">${sub}</div>
      ${acct}
      <div class="tt-row"><span>${d.kind === 'loan' ? 'Payment' : 'Amount'}</span><b>${money(d.kind === 'loan' ? it.payment : it.amount)} ${freqLabel(it.frequency)}</b></div>
      ${d.kind === 'loan' && it.balance ? `<div class="tt-row"><span>Balance</span><b>${money(it.balance)}${it.rate ? ` @ ${(+it.rate).toFixed(2)}%` : ''}</b></div>` : ''}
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

  const zoom = d3.zoom().scaleExtent([0.12, 4]).on('zoom', e => { root.attr('transform', e.transform); placeCard(); });
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', e => { if (e.target === svgEl) cfg.onBackground(); });

  let fitOnEnd = false;
  const sim = d3.forceSimulation().alphaDecay(0.028).velocityDecay(0.35).on('tick', ticked)
    .on('end', () => { if (fitOnEnd) { fitOnEnd = false; fit(); } });

  const world = () => {
    const w = svgEl.clientWidth || 900, h = svgEl.clientHeight || 600, portrait = h > w * 1.15;
    const perCol = ['inflow', 'loan', 'bill'].map(k => nodes.filter(n => n.kind === k).length);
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
  const shape = d => (d.kind === 'loan' ? hexPath(d.r) : circlePath(d.r));
  const ringColor = d => ({ ok: '#34d399', partial: '#fbbf24', none: '#f43f5e', over: '#f43f5e' }[statusClass(d.kind, d.frac)]);
  const hullLine = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6));

  function anchor(d) {
    const { W, H, portrait } = world();
    if (layout === 'flow') {
      const col = d.kind === 'inflow' ? 0.14 : d.kind === 'loan' ? 0.52 : 0.86;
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
        .force('radial', d3.forceRadial(d => (d.kind === 'inflow' ? (manyIn ? R * 0.12 : 0) : d.kind === 'loan' ? R * 0.3 : R * 0.48), W / 2, H / 2).strength(0.8));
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
    nodeSel.select('.shine').attr('d', d => (d.kind === 'loan' ? hexPath(d.r - 1) : circlePath(d.r - 1)));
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
    else if (act === 'flow') (d.kind === 'inflow' ? startFlow(d.id, null) : startFlow(state.inflows[0]?.id, d.id));
    else if (act === 'unpin') { api.unpin(d); api.showCard(d); }
  },
});

/* ---------- Summary map: grouped by inflow type, loan type and bill category ---------- */
const groupIdOf = (kind, item) => (kind === 'bill' ? `g:bill:${catOf(item).id}` : `g:${kind}:${item.type}`);
let sumGroups = new Map();
function summaryData() {
  const M = metrics();
  const groups = new Map();
  const add = (kind, item) => {
    const gid = groupIdOf(kind, item);
    let g = groups.get(gid);
    if (!g) {
      const meta = kind === 'bill' ? catOf(item) : typeRec(kind, item.type);
      g = { id: gid, kind, key: kind === 'bill' ? catOf(item).id : item.type, group: true, name: meta.name, icon: meta.icon,
        color: kind === 'inflow' ? INFLOW_COLOR : kind === 'loan' ? LOAN_COLOR : meta.color, members: [], cap: 0, used: 0, need: 0, funded: 0 };
      groups.set(gid, g);
    }
    const c = coverage(kind, item, M);
    g.members.push({ kind, item, c });
    if (kind === 'inflow') { g.cap += c.cap; g.used += c.used; } else { g.need += c.need; g.funded += c.need ? Math.min(c.funded, c.need) : c.funded; }
  };
  state.inflows.forEach(i => add('inflow', i));
  state.loans.forEach(l => add('loan', l));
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
    : d.kind === 'loan' ? state.loanTypes.map(t => t.id).filter(id => state.loans.some(l => l.type === id))
    : [...new Set(state.bills.map(b => catOf(b).id))];
  const i = order.indexOf(d.key);
  return i < 0 ? 0.5 : (i + 1) / (order.length + 1);
}
function groupInfo(d, card, links) {
  const g = d.g, inflow = g.kind === 'inflow';
  const what = inflow ? 'Inflow account type' : g.kind === 'loan' ? 'Loan type' : 'Bill category';
  const noun = inflow ? 'account' : g.kind === 'loan' ? 'loan' : 'bill';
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
  if (!state || (!state.loans.length && !state.bills.length)) { el.hidden = true; el.innerHTML = ''; return; }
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
    const sub = loan ? `Loan · ${esc(typeRec('loan', item.type).name)}` : `Bill · ${esc(catOf(item).name)}`;
    const acct = maskAcct(item.accountNumber);
    return `<button type="button" class="up-row ${when}${item.autopay ? ' is-auto' : ' is-manual'}" data-up="row" data-id="${item.id}" title="Show on the map">
      <span class="up-date"><b>${r.date.getDate()}</b><small>${wd(r.date)}</small></span>
      <span class="item-icon${loan ? ' hex' : ''}" style="--c:${loan ? LOAN_COLOR : catOf(item).color}">${esc(nodeIcon(kind, item))}</span>
      <span class="up-main">
        <span class="up-name"><span class="up-nm">${esc(item.name)}</span>${item.autopay
          ? '<span class="up-pay auto" title="Paid automatically">⟳ Autopay</span>'
          : `<span class="up-pay manual${n >= 0 && n <= 7 ? ' urgent' : ''}" title="Not on autopay. Pay this one yourself">✋ Manual</span>`}</span>
        <span class="up-sub">${sub} · ${esc(freqLabel(item.frequency))}${acct ? ` · <span class="acct">${esc(acct)}</span>` : ''}</span>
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
function sortByCreation(s) {
  for (const c of ['inflows', 'loans', 'bills', 'flows', 'categories', 'inflowTypes', 'loanTypes', 'frequencies']) {
    if (!Array.isArray(s[c])) continue;
    const key = d => {
      if (typeof d.createdAt === 'number') return d.createdAt;
      const i = DEFAULT_ORDER[c]?.indexOf(d.id) ?? -1;
      return i >= 0 ? i : Number.MAX_SAFE_INTEGER;
    };
    s[c].sort((x, y) => key(x) - key(y));
  }
  return s;
}
function lockVault(msg) {
  Store.lock();
  state = null;
  ui.selected = null; ui.editing = null;
  G.reset(); S.reset(); ui.expanded.clear();
  $('#tabBody').innerHTML = ''; $('#stats').innerHTML = '';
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
      for (const c of ['inflowTypes', 'loanTypes', 'frequencies']) {
        if (!state[c]?.length) { state[c] = base[c]; const docs = state[c]; persist(() => Store.put(c, docs)); }
      }
      if (!state.settings.icons?.length) { state.settings.icons = base.settings.icons; persist(() => Store.saveSettings(state.settings)); }
    }
    $('#vaultPass').value = ''; $('#vaultConfirm').value = '';
    document.body.classList.remove('locked');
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
  I('401(k) Retirement', 'pension', 0, 'monthly', 'Employer plan', 118500);
  const fre = I('Freelance Design', 'freelance', 1400, 'monthly');
  const rent = I('Maple St Rental', 'rental', 1950, 'monthly');

  const mort = L('Home Mortgage', 'mortgage', 'Northstar Bank', 312000, 6.25, 2150, 'monthly', 1);
  const car = L('Car Loan', 'auto', 'Credit Union', 18400, 5.9, 465, 'monthly', 15);
  const stu = L('Grad School Loan', 'student', 'Federal servicer', 27500, 4.5, 310, 'monthly', 20);
  const cc = L('Rewards Card', 'credit', 'Card issuer', 3200, 22.9, 250, 'monthly', 25, false);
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

  due(water, ymd(0, 18)); due(ains, ymd(0, 1)); due(hins, ymd(2, 1)); due(tax, ymd(0, 28)); due(groc, ymd(0, 5)); due(fuel, ymd(0, 3));

  F(pay, chk, 6900, 'monthly', 'Direct deposit');
  F(chk, mort, 2150); F(chk, car, 465); F(chk, elec, 140); F(chk, water, 130, 'bimonthly');
  F(chk, net, 75); F(chk, mob, 95); F(chk, groc, 180, 'weekly'); F(chk, day, 1100);
  F(chk, hins, 1450, 'annual'); F(chk, sav, 500, 'monthly', 'Emergency fund');
  F(fre, stu, 310); F(fre, cc, 250); F(fre, tv, 32); F(fre, music, 11); F(fre, gym, 45); F(fre, fuel, 40, 'weekly');
  F(rent, rmort, 1240); F(rent, ains, 780, 'semiannual');
  F(sav, tax, 200, 'monthly', 'Partial — saving up');
  const t0 = Date.now();
  ['inflows', 'loans', 'bills', 'flows'].forEach(c => s[c].forEach((d, i) => (d.createdAt = t0 + i)));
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
