'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';

type InstallPrompt = Event & { prompt: () => Promise<unknown> };
let promptEvent: InstallPrompt | null = null;
let installed = false;
const changed = 'splitdvide-install-changed';

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}

function installation() {
  return installed || window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && navigator.standalone === true) ? 'installed' : promptEvent;
}

// The browser may offer installation before the user opens account settings.
export function RegisterWorker() {
  useEffect(() => {
    function offer(event: Event) {
      event.preventDefault();
      promptEvent = event as InstallPrompt;
      window.dispatchEvent(new Event(changed));
    }
    function complete() {
      promptEvent = null;
      installed = true;
      window.dispatchEvent(new Event(changed));
    }
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', complete);
    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      // Browser policy or private mode can disable workers. The online app still works.
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', complete);
    };
  }, []);
  return null;
}

export function InstallApp() {
  const offer = useSyncExternalStore(subscribe, installation, () => null);
  if (offer === 'installed') return null;
  async function install() {
    if (!promptEvent) return;
    const prompt = promptEvent;
    promptEvent = null;
    window.dispatchEvent(new Event(changed));
    // A dismissed or unavailable prompt falls back to the manual instructions.
    try { await prompt.prompt(); } catch { /* The browser controls installation. */ }
  }
  return <section className="panel account-callout" aria-labelledby="install-title">
    <h2 id="install-title"><Download size={19} aria-hidden="true"/>Install Splitdvide</h2>
    {offer ? <button className="secondary" type="button" onClick={install}>Install app</button> : <>
      <p>On iPhone or iPad, open this page in Safari, tap Share and choose <strong>Add to Home Screen</strong>.</p>
      <p>In Chrome or Edge, open the browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong> if available.</p>
    </>}
    <p>Keep an internet connection to open your ledger and send messages.</p>
  </section>;
}
