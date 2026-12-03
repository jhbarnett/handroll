import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';

// PNG copies of an app's SVG icon, for the places that take no SVG: the install prompt, Android's maskable icon,
// iOS's home screen and Android's notification badge. The wasm is 2.5 MB, so routes.ts imports this module only
// when it has no rendered copy, and it starts once per isolate.
// No fonts are loaded: an icon's <text> draws nothing. The rest of the icon still renders.

export type IconVariant = 'any' | 'maskable' | 'apple' | 'badge';

let ready: Promise<void> | undefined;

/**
 * The icon on a 100×100 canvas, the way the platform shows it: the glyph on the accent.
 * - `any`: a tile with the install page's rounded corners (22 of 96) and the glyph at 60%, as the super app draws it.
 * - `maskable` and `apple`: the accent to every edge, since the launcher or iOS cuts the shape. A maskable glyph stays
 *   inside the 80% safe circle, so its box is 56% (the square that circle holds).
 * - `badge`: the glyph alone, every painted pixel white, on transparent: Android draws a badge from its alpha.
 */
function framed(icon: string, accent: string, variant: IconVariant) {
  const bytes = new TextEncoder().encode(icon);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const glyph = (box: number, extra = '') => {
    const at = (100 - box) / 2;
    return `<image x="${at}" y="${at}" width="${box}" height="${box}" href="data:image/svg+xml;base64,${btoa(binary)}"${extra}/>`;
  };
  const body = {
    any: `<rect width="100" height="100" rx="23" fill="${accent}"/>${glyph(60)}`,
    maskable: `<rect width="100" height="100" fill="${accent}"/>${glyph(56)}`,
    apple: `<rect width="100" height="100" fill="${accent}"/>${glyph(60)}`,
    badge: `<filter id="white"><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter>${glyph(80, ' filter="url(#white)"')}`,
  }[variant];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
}

/** The PNG of one variant at `size` pixels square. */
export async function renderIcon(icon: string, accent: string, variant: IconVariant, size: number) {
  ready ??= initWasm(wasm);
  await ready;
  // Both objects hold wasm memory, which the isolate keeps until they are freed.
  const resvg = new Resvg(framed(icon, accent, variant), { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } });
  const image = resvg.render();
  try {
    return new Uint8Array(image.asPng()); // typed with an ArrayBuffer, which a Response body needs
  } finally {
    image.free();
    resvg.free();
  }
}
