// launcher + Stock Analyzer: who's signed in, and signing out
// old links such as /#/cards still open the right page of Trajectory Hub
if ((location.pathname === '/' || location.pathname === '/index.html') && /^#\/./.test(location.hash)) location.replace('/hub' + location.hash);
(() => {
  const bar = document.querySelector('.userbar'); if (!bar) return;
  const NAMES = { au: 'Trajectory Hub (Australia)', india: 'Trajectory Hub (India)', stocks: 'Stock Analyzer', admin: 'Administration' };
  fetch('api/auth/status', { cache: 'no-store' }).then(r => r.json()).then(s => {
    if (s.user) bar.querySelector('.who').textContent = s.user + (s.role === 'admin' ? ' · admin' : '');
    // the app list shows only what this person may open
    for (const li of document.querySelectorAll('.apps [data-app]')) {
      const a = li.dataset.app;
      li.hidden = a === 'admin' ? s.role !== 'admin' : !(s.apps || []).includes(a);
    }
    const d = new URLSearchParams(location.search).get('denied'), box = document.getElementById('denied');
    if (d && box) { box.hidden = false; box.textContent = `You don't have access to ${NAMES[d] || 'that app'}. Ask an administrator.`; }
    if (box && ![...document.querySelectorAll('.apps [data-app]')].some(li => !li.hidden)) { box.hidden = false; box.textContent = "You don't have access to any apps yet. Ask an administrator."; }
  }).catch(() => {});
  bar.querySelector('button').addEventListener('click', async () => {
    await fetch('api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'trajectoryhub' } }).catch(() => {});
    location.replace('/login');
  });
})();
