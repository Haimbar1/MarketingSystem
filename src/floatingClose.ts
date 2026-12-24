// A floating X for every popup (Haim, 2026-12-25): when a popup is scrolled and its own X leaves the screen,
// a round X appears at the top of the popup. Pressing it presses the popup's own X, so whatever that
// button does (asking about unsaved changes, for example) still happens. One listener for the whole app:
// new popups get it by themselves, as long as they are a dialog / "fixed inset-0" / .overlay with an X button.
export function startFloatingClose() {
  const POPUP = 'dialog[open], [role="dialog"], [aria-modal="true"], .fixed.inset-0, .overlay';
  let real: HTMLElement | null = null; // the popup's own X
  let area: Element | null = null; // what scrolls
  let frame = 0;

  const float = document.createElement('button');
  float.type = 'button';
  float.textContent = '✕';
  float.title = 'סגירה';
  float.setAttribute('aria-label', 'סגירה');
  float.setAttribute('data-floating-close', '');
  float.style.cssText = 'position:fixed;z-index:2147483000;width:40px;height:40px;min-height:0;margin:0;padding:0;border-radius:50%;'
    + 'border:1px solid #cbd5e1;background:#fff;color:#0f172a;font:700 18px/1 system-ui,sans-serif;cursor:pointer;'
    + 'box-shadow:0 4px 14px rgba(15,23,42,.3);display:none;align-items:center;justify-content:center';

  const isClose = (b: HTMLElement) => {
    const text = (b.textContent || '').trim();
    if (/^[✕✖×xX]$/.test(text)) return true;
    if (/^(סגור|סגירה|close)$/i.test(text)) return true;
    if (/^(סגור|סגירה|close)( חלון| הדרכה)?( \(esc\))?$/i.test((b.getAttribute('aria-label') || b.title || '').trim())) return true;
    return !text && !!b.querySelector('svg.lucide-x');
  };

  function hide() {
    real = null;
    area = null;
    float.style.display = 'none';
  }

  function check() {
    frame = 0;
    if (!area || !area.isConnected) return hide();
    const popup = area.closest(POPUP);
    if (!popup) return hide();
    // the X of the popup itself: the first one, near the top of what scrolls (an X further down removes a row)
    const scroller = area;
    const box = scroller.getBoundingClientRect();
    const own = Array.from(scroller.querySelectorAll('button')).find((b) => b !== float && b.offsetParent !== null && isClose(b)
      && b.getBoundingClientRect().top - box.top + scroller.scrollTop < 160);
    if (!own) return hide();
    const at = own.getBoundingClientRect();
    const top = Math.max(box.top, 0);
    if (at.top + at.height / 2 > top) return hide(); // still on screen, or its header is sticky
    real = own;
    // inside a modal <dialog> only the dialog's own content can be pressed
    const home = popup.closest('dialog') || document.body;
    if (float.parentNode !== home) home.append(float);
    float.style.top = `${top + 8}px`;
    float.style.left = `${Math.min(Math.max(at.left + at.width / 2 - 20, 8), window.innerWidth - 48)}px`;
    float.style.display = 'flex';
  }
  const soon = () => { if (!frame) frame = requestAnimationFrame(check); };

  // keep the press away from the page: a popup that closes on a press outside it would close without asking
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) float.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  float.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = real;
    hide();
    if (b && b.isConnected) b.click();
  });
  document.addEventListener('scroll', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !el.closest(POPUP)) return;
    // a list or a text box that scrolls inside the popup does not hold the popup's X
    if (el !== area && area && area.isConnected && area.contains(el)) return;
    area = el;
    soon();
  }, { capture: true, passive: true });
  window.addEventListener('resize', soon);
  // the popup closed or changed under the X
  new MutationObserver(() => { if (area) soon(); }).observe(document.documentElement, { childList: true, subtree: true });
}
