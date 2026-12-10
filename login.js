(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  // only go back to a page on this site
  const nextRaw = params.get('next') || '/';
  const next = (/^\/(?!\/)[\w./-]*$/.test(nextRaw) ? nextRaw : '/') + location.hash;
  let setupUser = '';
  const su = document.getElementById('setupUrl');
  if (su) su.textContent = `${location.protocol}//localhost${location.port ? ':' + location.port : ''}`;

  async function call(path, body) {
    const r = await fetch('api/auth/' + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'trajectoryhub' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `Server error ${r.status}`);
    return out;
  }
  function show(id) {
    for (const p of document.querySelectorAll('.pane')) p.hidden = p.id !== id;
    const f = $('#' + id + ' input'); if (f) f.focus();
  }
  function fail(form, msg) {
    form.querySelector('.err').textContent = msg;
    const card = $('#card'); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
  }
  // tidy codes as they're typed: digits only, "123 456"
  for (const input of document.querySelectorAll('input.code')) {
    input.addEventListener('input', () => {
      const d = input.value.replace(/\D/g, '').slice(0, 6);
      input.value = d.length > 3 ? d.slice(0, 3) + ' ' + d.slice(3) : d;
      if (d.length === 6) input.form.requestSubmit();
    });
  }
  const digits = v => String(v).replace(/\D/g, '');
  async function submit(form, fn) {
    const btn = form.querySelector('.go'); if (btn.disabled) return;
    form.querySelector('.err').textContent = '';
    btn.disabled = true;
    try { await fn(); } catch (e) { fail(form, e.message); } finally { btn.disabled = false; }
  }

  $('#signin').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    submit(f, async () => {
      if (!f.username.value.trim()) throw new Error('Enter your username.');
      if (digits(f.code.value).length !== 6) throw new Error('Enter the 6-digit code.');
      try { await call('login', { username: f.username.value, code: digits(f.code.value) }); }
      catch (err) { f.code.value = ''; f.code.focus(); throw err; }
      location.replace(next);
    });
  });

  $('#setup1').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    submit(f, async () => {
      const r = await call('setup', { username: f.username.value });
      setupUser = f.username.value;
      $('#secret').textContent = r.secret.replace(/(.{4})/g, '$1 ').trim();
      show('setup2');
      drawQr(r.uri);
    });
  });
  $('#setup2').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    submit(f, async () => {
      if (digits(f.code.value).length !== 6) throw new Error('Enter the 6-digit code.');
      try { await call('setup/confirm', { username: setupUser, code: digits(f.code.value) }); }
      catch (err) { f.code.value = ''; throw err; }
      location.replace(next);
    });
  });
  $('#restart').addEventListener('click', () => { $('#qr').innerHTML = ''; show('setup1'); });

  // The QR code is drawn here in the browser (the secret never goes to a third party).
  // The drawing library is only loaded during setup, pinned by its hash.
  function drawQr(uri) {
    const box = $('#qr'); box.classList.remove('fail'); box.textContent = '';
    const paint = () => {
      const q = window.qrcode(0, 'M'); q.addData(uri); q.make();
      box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    };
    if (window.qrcode) return paint();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
    s.integrity = 'sha256-GK45n4EYK8nekW6cd7GV3yDMWNby1VpisIWimfG/F4A=';
    s.crossOrigin = 'anonymous';
    s.onload = paint;
    s.onerror = () => { box.classList.add('fail'); box.textContent = "Couldn't draw the QR code. Use “Enter the key instead” below."; $('.manual').open = true; };
    document.head.appendChild(s);
  }

  if (params.get('reason') === 'idle') {
    const e = $('#signin .err'); e.textContent = 'You were signed out after a period of inactivity.'; e.classList.add('note');
  }
  call('status').then(s => {
    if (s.idleMinutes) $('#foot').textContent = `🔒\u00a0 You're signed out after ${s.idleMinutes} minute${s.idleMinutes === 1 ? '' : 's'} without activity.`;
    if (s.user) return location.replace(next);
    show(s.setup ? (s.canSetup ? 'setup1' : 'notlocal') : 'signin');
  }).catch(e => { show('signin'); $('#signin .err').textContent = e.message; });
})();
