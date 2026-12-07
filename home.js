// launcher + Stock Analyzer: who's signed in, and signing out
(() => {
  const bar = document.querySelector('.userbar'); if (!bar) return;
  fetch('api/auth/status', { cache: 'no-store' }).then(r => r.json()).then(s => {
    if (s.user) bar.querySelector('.who').textContent = s.user;
  }).catch(() => {});
  bar.querySelector('button').addEventListener('click', async () => {
    await fetch('api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'trajectoryhub' } }).catch(() => {});
    location.replace('/login');
  });
})();
