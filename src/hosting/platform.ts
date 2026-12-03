// Files the platform serves on every app origin. `pnpm build:client` writes client/dist first.
import clientJs from '../../client/client.js?raw';
import baseCss from '../../client/base.css?raw';
import uiJs from '../../client/dist/ui.js?raw';
import swBody from '../../client/dist/sw.js?raw';
import { sha256Hex } from '../core/auth';
import { liveFiles } from '../core/apps';

const JS = 'text/javascript; charset=utf-8';

const files: Record<string, { body: string; type: string }> = {
  '/_handroll/client.js': { body: clientJs, type: JS },
  '/_handroll/base.css': { body: baseCss, type: 'text/css; charset=utf-8' },
  '/_handroll/ui.js': { body: uiJs, type: JS },
};

let hashes: Promise<Record<string, string>> | undefined;
const platformHashes = () =>
  (hashes ??= Promise.all(Object.entries(files).map(async ([path, f]) => [path, await sha256Hex(f.body)] as const)).then(Object.fromEntries));

export async function platformFile(path: string) {
  const file = files[path];
  return file && { content: file.body, content_type: file.type, blob: (await platformHashes())[path] };
}

/** The service worker for an app's live version: its files and the platform's, each with its hash. Not `script.js`: it runs on the server and is never served. */
export async function serviceWorker(env: Env, appId: string) {
  const hashes = await platformHashes();
  const manifest = [
    ...(await liveFiles(env, appId)).filter((f) => f.path !== 'script.js').map((f) => ({ url: `/${f.path}`, revision: f.blob })),
    ...Object.keys(files).map((p) => ({ url: p, revision: hashes[p] })),
  ];
  return `const MANIFEST = ${JSON.stringify(manifest)};\n${swBody}`;
}

export function webManifest(app: { name: string; accent: string; grants: { share_target: boolean } }, origin: string) {
  const png = (src: string, size: number, purpose: string) => ({ src, sizes: `${size}x${size}`, type: 'image/png', purpose });
  return {
    id: '/',
    name: app.name,
    short_name: app.name,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone'],
    theme_color: app.accent,
    background_color: app.accent,
    icons: [
      png('/icon-192.png', 192, 'any'),
      png('/icon-512.png', 512, 'any'),
      png('/icon-maskable-192.png', 192, 'maskable'),
      png('/icon-maskable-512.png', 512, 'maskable'),
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
    // A launch from the home screen focuses the open window, where there is one.
    launch_handler: { client_mode: ['navigate-existing', 'auto'] },
    // The app names itself, so /install can ask navigator.getInstalledRelatedApps() whether it is installed.
    related_applications: [{ platform: 'webapp', url: `${origin}/manifest.webmanifest` }],
    ...(app.grants.share_target && { share_target: { action: '/share', method: 'GET', enctype: 'application/x-www-form-urlencoded', params: { title: 'title', text: 'text', url: 'url' } } }),
  };
}
