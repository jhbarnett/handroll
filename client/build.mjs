// Builds the platform files that need bundling into client/dist, which the Worker imports as text.
// client.js and base.css are served as written; ui.js and sw.js bundle npm packages.
import { build } from 'esbuild';

// UI SDK writes its behaviour CSS as <style> tags, which `style-src 'self'` blocks. A nonce-less
// <meta property="csp-nonce"> switches it to constructed style sheets (tried in a browser against this CSP). The platform
// also injects the tag into every page it serves; this covers a page without a <head>.
const META = `{const m=document.createElement("meta");m.setAttribute("property","csp-nonce");document.head.querySelector('meta[property="csp-nonce"]')||document.head.append(m)}`;
const COMPONENTS = ['dialog', 'menu', 'combobox', 'tabs', 'field', 'input', 'toast'];
const common = { bundle: true, minify: true, target: 'es2022', logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' } };

await Promise.all([
  build({
    ...common,
    format: 'esm',
    banner: { js: META },
    stdin: { contents: COMPONENTS.map((c) => `import "@ui-sdk/web/${c}";`).join('\n') + '\nexport { toast, createToaster } from "@ui-sdk/web/toast";', resolveDir: '.' },
    outfile: 'client/dist/ui.js',
  }),
  // The Worker prepends `const MANIFEST = [...]` per app, so the bundle must not be a module.
  build({ ...common, format: 'iife', entryPoints: ['client/sw.js'], outfile: 'client/dist/sw.js' }),
]);
