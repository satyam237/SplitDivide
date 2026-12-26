// Never cache a ledger, invite, receipt, message or session. Every navigation
// goes to the network. The only offline response is this fixed, public page.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== '/') return;

  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline · Splitdvide</title>
<style>
body{margin:0;padding:24px;min-height:100svh;box-sizing:border-box;display:grid;place-items:center;background:#f5f8f5;color:#103f35;font:1rem/1.5 system-ui,sans-serif}
main{max-width:26rem}h1{margin:1rem 0 .5rem;font-size:2rem}p{margin:0 0 1.5rem}a{display:inline-block;background:#103f35;color:white;border-radius:12px;padding:.8rem 1.4rem;font-weight:600;text-decoration:none}
</style></head><body><main><strong>Splitdvide</strong><h1>You’re offline</h1>
<p>Reconnect to open your ledger and messages.</p><a href="/">Try again</a></main></body></html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    },
  })));
});
