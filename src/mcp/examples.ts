/// <reference types="vite/client" />
// Ready-made apps an agent can start from: examples/<name>/app.json (create_app's arguments plus "about")
// and the app's files beside it. Bundled at build time; served as MCP resources handroll://examples/<name>.
import type { CreateAppInput } from '../contract';

export interface Example {
  name: string;
  about: string;
  app: CreateAppInput;
  files: Record<string, string>;
}

const sources = import.meta.glob('../../examples/*/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const examples: Record<string, Example> = {};
for (const [source, text] of Object.entries(sources)) {
  const [name, ...rest] = source.replace('../../examples/', '').split('/');
  const path = rest.join('/');
  const example = (examples[name] ??= { name, about: '', app: {} as CreateAppInput, files: {} });
  if (path === 'app.json') {
    const { about, ...app } = JSON.parse(text) as CreateAppInput & { about: string };
    Object.assign(example, { about, app });
  } else example.files[path] = text;
}

export const EXAMPLE_URI = 'handroll://examples/{name}';
