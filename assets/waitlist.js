/* The waitlist form (#waitlist-form): sends one sign-up to the Google Apps Script web app in waitlist/Code.gs.
   The address is NOT in this file: it goes in index.html, in data-waitlist-url on the <form>.
   The kit's assets/system.js still checks the fields and writes their errors, but it can't send this form: it only
   knows data-endpoint and action, and the form has neither. "You're on the waitlist" shows only after the answer
   {"ok": true, "saved": true}, which Code.gs gives once the row is in the Sheet, and at no other time. */
(() => {
  const form = document.getElementById('waitlist-form');
  if (!form) return;
  const status = form.querySelector('[data-form-status]');
  const button = form.querySelector('[type="submit"]');
  const SAY = {
    sending: 'Sending',
    sent: 'You’re on the waitlist. We’ll email you when Crozza opens near you.',
    closed: 'Sign-ups aren’t open yet from this page. Nothing was sent.',
    refused: 'Not sent: the waitlist didn’t accept these details. Check them and try again.',
    failed: 'Not sent: we couldn’t reach the waitlist. Your details are still here, so try again in a minute.'
  };
  const say = (key) => {
    status.dataset.state = key || '';
    status.textContent = SAY[key] || '';
    if (key && key !== 'sending') status.scrollIntoView({ block: 'nearest' }); // a phone: the button can be at the screen's foot, the answer under it
  };
  // the only places a sign-up may go: an Apps Script web app, or this computer for tests
  const ALLOWED = [/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//];
  // the live site's hostname, and this computer for tests; anywhere else (the Claude page) is a preview that can't send
  const LIVE = ['dexterelliot-code.github.io', 'localhost', '127.0.0.1'];
  const LIVE_FORM = 'https://dexterelliot-code.github.io/crozza/#waitlist';
  const preview = !LIVE.includes(location.hostname);
  const sayPreview = () => {
    const link = document.createElement('a');
    Object.assign(link, { href: LIVE_FORM, target: '_blank', rel: 'noopener', textContent: 'Use the live site' });
    status.dataset.state = 'preview';
    status.replaceChildren('This preview can’t send sign-ups. ', link, '.');
  };
  if (preview) sayPreview();
  let sending = false;

  // on the document and in the capture phase, so it runs before the kit's own submit listener on the form
  document.addEventListener('submit', async (e) => {
    if (e.target !== form) return;
    e.preventDefault();
    if (preview) { e.stopImmediatePropagation(); sayPreview(); status.scrollIntoView({ block: 'nearest' }); return; }
    if (sending) { e.stopImmediatePropagation(); return; }
    if (!form.checkValidity()) { status.dataset.state = 'invalid'; return; } // the kit writes the errors
    e.stopImmediatePropagation();
    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    form.querySelectorAll('.field__error').forEach((el) => { el.hidden = true; });

    const address = (form.dataset.waitlistUrl || '').trim();
    if (!ALLOWED.some((a) => a.test(address))) { say('closed'); return; }

    sending = true;
    say('');
    form.elements.page.value = location.origin + location.pathname;
    const body = new URLSearchParams(new FormData(form)); // url-encoded: Apps Script reads it, and no CORS preflight
    const hadFocus = document.activeElement === button;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    const slow = setTimeout(() => say('sending'), 300);
    const stop = new AbortController();
    const limit = setTimeout(() => stop.abort(), 30000);
    let result = 'failed';
    try {
      const res = await fetch(address, { method: 'POST', body, signal: stop.signal });
      const answer = res.ok ? await res.json() : null;
      if (answer && answer.ok === true && answer.saved === true) result = 'sent';
      else if (answer && answer.ok === false) result = 'refused';
    } catch { /* no connection, no answer in 30 seconds, or an answer that isn't JSON */ }
    clearTimeout(slow);
    clearTimeout(limit);
    if (result === 'sent') form.reset();
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (hadFocus) button.focus({ preventScroll: true });
    sending = false;
    say(result);
  }, true);
  form.dataset.ready = 'yes'; // tells the safety catch in index.html that this file is in charge
})();
