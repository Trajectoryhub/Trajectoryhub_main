// Administration: users, sessions, sign-in log, portfolios and site settings
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const main = $('#main');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = iso => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  const ago = iso => {
    if (!iso) return 'never';
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
  };
  // a short, readable device name from the browser's user agent
  const device = ua => {
    if (!ua) return 'Unknown device';
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
    const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl/i.test(ua) ? 'curl' : 'Browser';
    return os ? `${br} on ${os}` : br;
  };
  const EVENTS = {
    signed_in: ['✅ Signed in', 'good'], sign_in_failed: ['⛔ Sign-in failed', 'bad'], signed_out: ['👋 Signed out', ''],
    signed_out_idle: ['💤 Signed out (inactive)', ''], session_expired: ['⌛ Session expired (inactive)', ''],
    account_setup: ['🎉 First account set up', 'good'], vault_unlocked: ['🔓 Vault unlocked', 'good'],
    vault_wrong_passphrase: ['🔑 Wrong vault passphrase', 'bad'], vault_created: ['🆕 Vault created', 'warn'],
    vault_erased: ['🗑️ Vault erased', 'bad'], passphrase_changed: ['🔑 Passphrase changed', 'warn'],
    user_created: ['👤 User created', 'warn'], user_updated: ['✏️ User changed', 'warn'], user_deleted: ['🗑️ User deleted', 'bad'],
    authenticator_reset: ['📱 Authenticator reset', 'warn'], sessions_ended: ['⏏️ Sessions ended', 'warn'],
    session_ended_by_admin: ['⏏️ Session ended by admin', 'warn'], settings_changed: ['⚙️ Settings changed', 'warn'],
  };
  const PORT = { au: '🇦🇺 Australia', india: '🇮🇳 India' };
  let meta = { apps: {}, roles: ['admin', 'member'] }, enrol = null;

  async function call(method, path, body) {
    const r = await fetch('api/admin/' + path, {
      method, cache: 'no-store',
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'trajectoryhub' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out = await r.json().catch(() => ({}));
    if (r.status === 401 && out.signedOut) location.replace('/login?next=/admin' + location.hash);
    if (!r.ok) throw new Error(out.error || `Server error ${r.status}`);
    return out;
  }
  let tt;
  function toast(msg, kind = '') {
    const t = $('#toast'); t.textContent = msg; t.className = 'ad-toast ' + kind; t.hidden = false;
    clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 4000);
  }
  const fail = e => toast(e.message, 'error');

  // ---- QR codes (same pinned library as the login page, loaded only when needed)
  function qr(el, uri) {
    const paint = () => { const q = window.qrcode(0, 'M'); q.addData(uri); q.make(); el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); };
    if (window.qrcode) return paint();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
    s.integrity = 'sha256-GK45n4EYK8nekW6cd7GV3yDMWNby1VpisIWimfG/F4A=';
    s.crossOrigin = 'anonymous'; s.onload = paint;
    s.onerror = () => { el.textContent = "Couldn't draw the QR code; use the key."; };
    document.head.appendChild(s);
  }
  const enrolBox = e => `<div class="enrol" id="enrol">
      <div class="qr" id="enrolQr" aria-label="QR code for ${esc(e.username)}"></div>
      <div><h2>📱 ${e.reset ? 'New authenticator for' : 'Set up'} ${esc(e.username)}</h2>
        <p class="muted">Have <b>${esc(e.username)}</b> scan this in Google Authenticator (tap <b>+</b> → <b>Scan a QR code</b>), or enter the key under <b>Enter a setup key</b> (time based). They then sign in with their username and the 6-digit code.</p>
        <code>${esc(e.secret.replace(/(.{4})/g, '$1 ').trim())}</code>
        <p class="muted">This is shown only once. Close it when they've scanned it.</p>
        <button class="btn" type="button" data-act="closeEnrol">Done</button></div></div>`;

  // ---------------------------------------------------------------- tabs
  const TABS = { overview, users, sessions, log, vaults, settings };
  function show(tab) {
    if (!TABS[tab]) tab = 'overview';
    for (const b of document.querySelectorAll('.ad-tabs button')) b.setAttribute('aria-selected', b.dataset.tab === tab);
    main.innerHTML = '<p class="muted">Loading…</p>';
    TABS[tab]().catch(e => { main.innerHTML = `<div class="ad-card"><p class="muted">Couldn't load this: ${esc(e.message)}</p></div>`; });
  }
  const current = () => (location.hash.slice(1) || 'overview');
  document.querySelector('.ad-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (b) location.hash = b.dataset.tab;
  });
  addEventListener('hashchange', () => show(current()));

  // ---------------------------------------------------------------- overview
  async function overview() {
    const o = await call('GET', 'overview'); meta = { ...meta, apps: o.apps, roles: o.roles };
    const k = (label, val, sub, cls = '') => `<div class="ad-card kpi ${cls}"><span>${label}</span><b>${val}</b><small>${sub}</small></div>`;
    main.innerHTML = `<div class="ad-grid">
        ${k('Users', o.u.total, `${o.u.admins} admin${o.u.admins === 1 ? '' : 's'}${o.u.disabled ? ` · ${o.u.disabled} disabled` : ''}`)}
        ${k('Signed in now', o.sessions, 'active sessions')}
        ${k('Sign-ins (24 h)', o.signins24h, 'successful')}
        ${k('Failed attempts (24 h)', o.failed24h, 'wrong codes or passphrases', o.failed24h ? 'bad' : '')}
      </div>
      <div class="ad-grid">${o.portfolios.map(p => `<div class="ad-card">
          <h2>${PORT[p.key]} portfolio</h2>
          <p class="muted">${p.hasVault ? `<span class="pill good">Vault set up</span> ${p.records} encrypted records` : '<span class="pill muted">No vault yet</span>'}</p>
          <p class="muted">Database <span class="mono">${esc(p.database)}</span>${p.lastChange ? ` · last change ${ago(p.lastChange)}` : ''}<br>
          Emails queued: ${p.mailPending}${p.mailFailed ? ` · <span class="txt-bad">${p.mailFailed} failed</span>` : ''}</p></div>`).join('')}
        <div class="ad-card"><h2>✉️ Email server</h2>
          <p class="muted">${o.smtp.configured ? `<span class="pill good">Ready</span> ${esc(o.smtp.host)}` : `<span class="pill bad">Not set up</span> ${esc(o.smtp.problem || '')}`}</p></div>
        <div class="ad-card"><h2>⏱️ Sign-in rules</h2>
          <p class="muted">Signed out after <b>${o.settings.idleMinutes} min</b> without activity, and after <b>${o.settings.sessionHours} h</b> at most. <a href="#settings">Change</a></p></div>
      </div>
      <div class="ad-card"><div class="ad-row"><h2>Recent sign-in activity</h2><a class="btn" href="#log">Full log →</a></div><div id="recent"></div></div>`;
    const l = await call('GET', 'log?limit=8');
    $('#recent').innerHTML = logTable(l.entries);
  }

  // ---------------------------------------------------------------- users
  async function users() {
    if (!meta.apps.au) { const o = await call('GET', 'overview'); meta = { ...meta, apps: o.apps, roles: o.roles }; }
    const { users } = await call('GET', 'users');
    const appChecks = (name, sel) => Object.entries(meta.apps).map(([k, v]) => `<label><input type="checkbox" name="${name}" value="${k}"${sel.includes(k) ? ' checked' : ''}> ${esc(v)}</label>`).join('');
    main.innerHTML = `<div class="ad-card"><h2>Add a user</h2>
        <p class="muted">Each person signs in with their own username and Google Authenticator. Choose which apps they may open; administrators can also open Administration. Portfolio data is shared by everyone who can open that portfolio, and each portfolio still asks for its vault passphrase.</p>
        <form class="form" id="addUser" autocomplete="off">
          <label class="field"><span>Username</span><input name="username" required minlength="3" maxlength="40" autocapitalize="none" spellcheck="false"></label>
          <label class="field"><span>Role</span><select name="role"><option value="member">Member</option><option value="admin">Administrator</option></select></label>
          <div class="field wide"><span>May open</span><div class="checks">${appChecks('apps', ['au', 'india', 'stocks'])}</div></div>
          <div><button class="btn primary" type="submit">Add user</button></div>
        </form>${enrol ? enrolBox(enrol) : ''}</div>
      <div class="ad-card"><h2>Users</h2><div class="tbl-wrap"><table class="ad"><thead><tr><th>User</th><th>Role</th><th>May open</th><th>Last sign-in</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr class="${u.disabled ? 'off' : ''}" data-user="${esc(u.username)}">
          <td><b>${esc(u.username)}</b>${u.me ? ' <span class="pill muted">you</span>' : ''}${u.disabled ? ' <span class="pill bad">disabled</span>' : ''}
            <small>added ${when(u.created)}${u.createdBy ? ' by ' + esc(u.createdBy) : ''}</small></td>
          <td><select data-edit="role" aria-label="Role for ${esc(u.username)}"${u.me ? ' disabled' : ''}>${meta.roles.map(r => `<option value="${r}"${r === u.role ? ' selected' : ''}>${r === 'admin' ? 'Administrator' : 'Member'}</option>`).join('')}</select></td>
          <td><div class="checks">${appChecks('app', u.apps)}</div></td>
          <td>${ago(u.lastLogin)}<small>${u.sessions ? `${u.sessions} active session${u.sessions === 1 ? '' : 's'}` : 'not signed in'}</small></td>
          <td><div class="acts">
            <button class="btn" type="button" data-act="reset" title="New QR code for a new or lost phone">📱 Reset authenticator</button>
            ${u.sessions ? '<button class="btn" type="button" data-act="signout">⏏️ Sign out</button>' : ''}
            ${u.me ? '' : `<button class="btn" type="button" data-act="${u.disabled ? 'enable' : 'disable'}">${u.disabled ? '✅ Enable' : '⛔ Disable'}</button>
            <button class="btn danger" type="button" data-act="delete">🗑️ Delete</button>`}</div></td></tr>`).join('')}
      </tbody></table></div></div>`;
    if (enrol) qr($('#enrolQr'), enrol.uri);
  }
  main.addEventListener('submit', async e => {
    if (e.target.id === 'addUser') {
      e.preventDefault();
      const f = e.target, apps = [...f.querySelectorAll('[name=apps]:checked')].map(x => x.value);
      try {
        const r = await call('POST', 'users', { username: f.username.value, role: f.role.value, apps });
        enrol = { ...r, reset: false }; toast(`Added ${r.username}`); users();
      } catch (err) { fail(err); }
    } else if (e.target.id === 'settingsForm') {
      e.preventDefault();
      const f = e.target;
      try {
        await call('POST', 'settings', { idleMinutes: +f.idle.value, sessionHours: +f.hours.value });
        toast('Settings saved'); settings();
      } catch (err) { fail(err); }
    }
  });
  main.addEventListener('change', async e => {
    const tr = e.target.closest('tr[data-user]'); if (!tr) return;
    const user = tr.dataset.user;
    try {
      if (e.target.dataset.edit === 'role') await call('POST', `users/${encodeURIComponent(user)}`, { role: e.target.value });
      else if (e.target.name === 'app') await call('POST', `users/${encodeURIComponent(user)}`, { apps: [...tr.querySelectorAll('[name=app]:checked')].map(x => x.value) });
      else return;
      toast(`Updated ${user}`);
    } catch (err) { fail(err); }
    users();
  });
  main.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, tr = b.closest('tr'), user = tr?.dataset.user, u = encodeURIComponent(user || '');
    try {
      if (act === 'closeEnrol') { enrol = null; $('#enrol')?.remove(); return; }
      if (act === 'reset') {
        if (!confirm(`Give ${user} a new authenticator? Their current one stops working and they're signed out.`)) return;
        enrol = { ...(await call('POST', `users/${u}/reset`)), reset: true }; toast(`New authenticator for ${user}`); users(); window.scrollTo(0, 0);
      } else if (act === 'signout') {
        const r = await call('POST', `users/${u}/signout`); toast(`Ended ${r.ended} session${r.ended === 1 ? '' : 's'} for ${user}`); users();
      } else if (act === 'disable' || act === 'enable') {
        if (act === 'disable' && !confirm(`Disable ${user}? They're signed out and can't sign in until enabled again.`)) return;
        await call('POST', `users/${u}`, { disabled: act === 'disable' }); toast(`${user} ${act}d`); users();
      } else if (act === 'delete') {
        if (!confirm(`Delete ${user}? This can't be undone. Portfolio data is not affected.`)) return;
        await call('POST', `users/${u}/delete`); toast(`Deleted ${user}`); users();
      } else if (act === 'endSession') {
        await call('POST', `sessions/${b.dataset.id}/end`); toast('Session ended'); sessions();
      } else if (act === 'erase') {
        const p = b.dataset.p, name = PORT[p];
        const typed = prompt(`Erase the ${name} vault? Every record in this portfolio is permanently deleted (backups are not affected). Use this only if the passphrase is lost.\n\nType ERASE to confirm.`);
        if (typed === null) return;
        const r = await call('POST', `vaults/${p}/erase`, { confirm: typed.trim() });
        toast(`Erased the ${name} vault (${r.deleted} records)`); vaults();
      } else if (act === 'more') {
        const r = await call('GET', 'log?' + logQuery(b.dataset.before));
        b.closest('tr').remove();
        $('#logBody').insertAdjacentHTML('beforeend', logRows(r.entries) + moreRow(r.entries));
      } else if (act === 'csv') {
        const r = await call('GET', 'log?limit=500&' + logQuery());
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = ['time,user,event,portfolio,ip,device,detail', ...r.entries.map(x => [x.at, x.user, x.event, x.portfolio, x.ip, x.device, x.detail].map(q).join(','))].join('\n');
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `sign-in-log-${new Date().toISOString().slice(0, 10)}.csv` });
        a.click(); URL.revokeObjectURL(a.href);
      }
    } catch (err) { fail(err); }
  });

  // ---------------------------------------------------------------- sessions
  async function sessions() {
    const { sessions } = await call('GET', 'sessions');
    main.innerHTML = `<div class="ad-card"><h2>Signed in now</h2>
      <p class="muted">Everyone with an active session. Ending a session signs that device out straight away.</p>
      <div class="tbl-wrap"><table class="ad"><thead><tr><th>User</th><th>Device</th><th>IP address</th><th>Signed in</th><th>Last active</th><th></th></tr></thead><tbody>
      ${sessions.map(s => `<tr><td><b>${esc(s.user)}</b>${s.current ? ' <span class="pill muted">this device</span>' : ''}</td>
          <td>${esc(device(s.device))}<small>${esc(s.device || '')}</small></td><td class="mono">${esc(s.ip || '—')}</td>
          <td>${when(s.started)}<small>ends ${when(s.expires)} at the latest</small></td><td>${ago(s.lastSeen)}</td>
          <td>${s.current ? '' : `<button class="btn" type="button" data-act="endSession" data-id="${s.id}">⏏️ End</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nobody is signed in.</td></tr>'}
      </tbody></table></div></div>`;
  }

  // ---------------------------------------------------------------- sign-in log
  let logFilter = { user: '', event: '', failed: '' };
  const logQuery = before => new URLSearchParams({ ...Object.fromEntries(Object.entries(logFilter).filter(([, v]) => v)), ...(before ? { before } : {}) }).toString();
  const logRows = rows => rows.map(x => {
    const [label, cls] = EVENTS[x.event] || [x.event, ''];
    return `<tr><td>${when(x.at)}</td><td><span class="ev ${cls}">${esc(label)}</span>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</td>
      <td>${esc(x.user || '—')}</td><td>${x.portfolio ? PORT[x.portfolio] || esc(x.portfolio) : ''}</td>
      <td class="mono">${esc(x.ip || '')}</td><td>${esc(device(x.device))}</td></tr>`;
  }).join('');
  const moreRow = rows => rows.length >= 200 ? `<tr><td colspan="6"><button class="btn" type="button" data-act="more" data-before="${rows.at(-1).id}">Show older</button></td></tr>` : '';
  const logTable = rows => rows.length ? `<div class="tbl-wrap"><table class="ad"><thead><tr><th>When</th><th>What</th><th>User</th><th>Portfolio</th><th>IP address</th><th>Device</th></tr></thead>
      <tbody id="logBody">${logRows(rows)}${moreRow(rows)}</tbody></table></div>` : '<p class="muted">Nothing logged yet.</p>';
  async function log() {
    const r = await call('GET', 'log?' + logQuery());
    main.innerHTML = `<div class="ad-card"><div class="ad-row"><h2>Sign-in log</h2><button class="btn" type="button" data-act="csv">⬇️ Download CSV</button></div>
      <p class="muted">Every sign-in, failed attempt, sign-out, vault unlock and wrong passphrase, and every change made here, with the IP address and device. Kept for a year.</p>
      <form class="filters" id="logFilter">
        <label class="field"><span>User</span><input name="user" value="${esc(logFilter.user)}" placeholder="any"></label>
        <label class="field"><span>Event</span><select name="event"><option value="">Any</option>${Object.entries(EVENTS).map(([k, [l]]) => `<option value="${k}"${logFilter.event === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="checks"><input type="checkbox" name="failed"${logFilter.failed ? ' checked' : ''}> Failed attempts only</label>
      </form>${logTable(r.entries)}</div>`;
  }
  main.addEventListener('input', e => {
    const f = e.target.closest('#logFilter'); if (!f) return;
    clearTimeout(tt); logFilter = { user: f.user.value.trim(), event: f.event.value, failed: f.failed.checked ? '1' : '' };
    clearTimeout(main._lf); main._lf = setTimeout(log, 350);
  });

  // ---------------------------------------------------------------- portfolios & passphrases
  async function vaults() {
    const o = await call('GET', 'overview');
    main.innerHTML = `<div class="ad-card"><h2>Portfolios &amp; passphrases</h2>
      <p class="muted">Each portfolio's data is encrypted in the browser with its own vault passphrase, so the server (and this page) can never see or reset it. To <b>change a passphrase</b>, open the portfolio and use <b>⚙ Settings → Vault passphrase</b>: everything is re-encrypted with the new one. If a passphrase is <b>lost</b>, the data can't be recovered: erase the vault and restore a backup (restoring asks for the passphrase the backup was made with).</p></div>
      <div class="ad-grid">${o.portfolios.map(p => `<div class="ad-card">
        <h2>${PORT[p.key]}</h2>
        <p class="muted">${p.hasVault ? '<span class="pill good">Vault set up</span>' : '<span class="pill muted">No vault yet</span>'}</p>
        <table class="ad"><tbody>
          <tr><td>Created</td><td>${when(p.created)}</td></tr>
          <tr><td>Passphrase last changed</td><td>${p.hasVault ? (p.passphraseChanged ? when(p.passphraseChanged) : 'never (since created)') : '—'}</td></tr>
          <tr><td>Encrypted records</td><td>${p.records}</td></tr>
          <tr><td>Last change to data</td><td>${p.lastChange ? when(p.lastChange) : '—'}</td></tr>
          <tr><td>Database</td><td class="mono">${esc(p.database)}</td></tr>
        </tbody></table>
        <div class="acts" style="margin-top:12px">
          <a class="btn primary" href="${p.key === 'india' ? '/india/' : '/hub'}#/settings">🔑 Change passphrase</a>
          ${p.hasVault ? `<button class="btn danger" type="button" data-act="erase" data-p="${p.key}">🗑️ Erase vault</button>` : ''}
        </div></div>`).join('')}</div>`;
  }

  // ---------------------------------------------------------------- settings
  async function settings() {
    const o = await call('GET', 'overview');
    main.innerHTML = `<div class="ad-card"><h2>Sign-in settings</h2>
      <p class="muted">Apply to everyone, straight away.</p>
      <form class="form" id="settingsForm">
        <label class="field"><span>Sign out after inactivity (minutes)</span><input name="idle" type="number" min="1" max="240" value="${o.settings.idleMinutes}" required></label>
        <label class="field"><span>Longest sign-in (hours)</span><input name="hours" type="number" min="1" max="168" value="${o.settings.sessionHours}" required></label>
        <div><button class="btn primary" type="submit">Save</button></div>
      </form>
      <p class="muted">The longest sign-in applies to new sign-ins. Each portfolio also locks its vault after 15 minutes without activity.</p></div>
      <div class="ad-card"><h2>✉️ Email server</h2>
        <p class="muted">${o.smtp.configured ? `Sending through <b>${esc(o.smtp.host)}</b>.` : esc(o.smtp.problem || 'Not set up.')} The SMTP settings live in a file on the server (see the README); each portfolio sets its own alert rules in ⚙ Settings.</p></div>
      <div class="ad-card"><h2>Lost access?</h2>
        <p class="muted">If every administrator loses their phone, run <span class="mono">.venv/bin/python server.py --reset-login</span> on the server: it removes all sign-in accounts so you can set one up again (portfolio data is kept).</p></div>`;
  }

  show(current());
})();
