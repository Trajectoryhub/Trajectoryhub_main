// Signs you out of the whole site after a period without activity (the server enforces the
// same limit). Activity in any open tab counts, a warning shows a minute before, and
// "Stay signed in" keeps the session going.
(() => {
  'use strict';
  const KEY = 'trajectory.lastActive';
  const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'trajectoryhub' };
  let limit = 15 * 60e3, lastPing = 0, box = null, done = false;

  const now = () => Date.now();
  const last = () => { try { return +localStorage.getItem(KEY) || now(); } catch { return mine; } };
  let mine = now();
  const mark = () => { mine = now(); try { localStorage.setItem(KEY, String(mine)); } catch {} };

  function ping() {
    lastPing = now();
    fetch('api/auth/ping', { method: 'POST', headers: H, body: '{}', cache: 'no-store' })
      .then(r => r.json().then(j => {
        if (r.status === 401) return signOut();
        if (j.idleMinutes) limit = j.idleMinutes * 60e3;
      })).catch(() => {});
  }
  function signOut() {
    if (done) return; done = true;
    fetch('api/auth/logout', { method: 'POST', headers: H, body: '{"reason":"idle"}' }).catch(() => {}).finally(() => {
      location.replace('/login?reason=idle&next=' + encodeURIComponent(location.pathname) + location.hash);
    });
  }
  function warn(secs) {
    if (!box) {
      box = document.createElement('div');
      box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-live', 'assertive');
      box.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;display:flex;gap:14px;align-items:center;'
        + 'max-width:calc(100vw - 32px);padding:12px 14px 12px 18px;border-radius:14px;background:#16213f;color:#e8ecff;border:1px solid #fbbf24;'
        + 'box-shadow:0 20px 40px -10px #000;font:14px Sora,system-ui,sans-serif';
      box.innerHTML = '<span></span><button type="button" style="font:inherit;font-weight:600;padding:8px 14px;border-radius:10px;border:0;'
        + 'background:#8ea2ff;color:#0a0f24;cursor:pointer;white-space:nowrap">Stay signed in</button>';
      box.querySelector('button').onclick = () => { mark(); ping(); hide(); };
      document.body.appendChild(box);
    }
    box.querySelector('span').textContent = `You'll be signed out in ${secs} s because you've been inactive.`;
  }
  const hide = () => { box?.remove(); box = null; };

  // the warning only goes away when you choose to stay, so a stray mouse move doesn't hide it unseen
  const onActivity = () => { if (!box) mark(); };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'mousemove'])
    addEventListener(ev, onActivity, { passive: true, capture: true });
  addEventListener('storage', e => { if (e.key === KEY && box && +e.newValue > now() - 5e3) hide(); });

  setInterval(() => {
    if (done) return;
    const idle = now() - last(), left = limit - idle;
    if (left <= 0) return signOut();
    if (left <= 60e3) warn(Math.ceil(left / 1e3)); else hide();
    // tell the server about recent activity (at most once a minute)
    if (idle < 60e3 && now() - lastPing > 60e3) ping();
  }, 1000);
  mark(); ping();
})();
