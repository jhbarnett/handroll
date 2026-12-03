import { useEffect, useState } from 'preact/hooks';

// Installing the super app from the browser. Chrome offers it through `beforeinstallprompt`, which comes early and
// once, so it is caught here at startup and kept until Settings asks for it.

type Offer = Event & { prompt(): Promise<unknown> };
let offer: Offer | null = null;
let changed = () => {};

// Already an app: opened from the home screen, or inside the Android app. Its first page carries ?source=twa, which
// app.tsx remembers for the visit after this module has run, so both are read. Storage can be blocked: then it throws.
const inAndroidApp = () => {
  try {
    return location.search.includes('source=twa') || Boolean(sessionStorage.getItem('handroll:twa'));
  } catch {
    return false;
  }
};
let installed = matchMedia('(display-mode: standalone)').matches || document.referrer.startsWith('android-app://') || inAndroidApp();
// The manifest names the Android app, so Chrome can say whether it is on this phone already.
(navigator as any).getInstalledRelatedApps?.().then((apps: unknown[]) => apps.length && ((installed = true), changed()), () => {});
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // Settings offers it instead of the browser's own banner
  offer = e as Offer;
  changed();
});
addEventListener('appinstalled', () => {
  installed = true;
  changed();
});

/**
 * Opens the browser's install dialog, settled once it is answered either way; null when there is nothing to install or
 * the browser has not offered it.
 */
export function useInstall() {
  const [, rerender] = useState(0);
  useEffect(() => {
    changed = () => rerender((n) => n + 1);
    return () => void (changed = () => {});
  }, []);
  const o = offer;
  return installed || !o ? null : () => o.prompt().then(() => ((offer = null), changed()));
}
