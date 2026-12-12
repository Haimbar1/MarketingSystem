// An open page notices a new deploy (Haim, 2026-12-12 — a page opened before an update showed the server's new
// actions as raw names without the "בצע" button). Every 5 minutes and when the tab comes back, it re-reads "/"
// and compares the hashed /assets/index-*.js with its own; a new one shows a bar "יש גרסה חדשה · רענן".
const mine = () => [...document.querySelectorAll('script[src]')].map(s => (s as HTMLScriptElement).src.match(/\/assets\/index-[\w-]+\.js/)?.[0]).find(Boolean) || null;

let shown = false;
function showBar() {
  if (shown) return; shown = true;
  const bar = document.createElement('div');
  bar.dir = 'rtl';
  bar.style.cssText = 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9999;background:#1e3a8a;color:#fff;padding:10px 16px;border-radius:12px;box-shadow:0 6px 20px rgba(0,0,0,.25);font:600 14px system-ui,sans-serif;display:flex;gap:12px;align-items:center';
  bar.innerHTML = '<span>יש גרסה חדשה של המערכת</span>';
  const btn = document.createElement('button');
  btn.textContent = 'רענן עכשיו';
  btn.style.cssText = 'background:#fff;color:#1e3a8a;border:0;border-radius:8px;padding:4px 12px;font:inherit;cursor:pointer';
  btn.onclick = () => location.reload();
  bar.appendChild(btn);
  document.body.appendChild(bar);
}

async function check() {
  const have = mine();
  if (!have || shown) return;
  try {
    const html = await fetch('/', { cache: 'no-store' }).then(r => r.text());
    const live = html.match(/\/assets\/index-[\w-]+\.js/)?.[0];
    if (live && live !== have) showBar();
  } catch { /* offline - next time */ }
}

export function startVersionCheck() {
  if (!mine()) return; // dev server: no hashed bundle
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);
}
