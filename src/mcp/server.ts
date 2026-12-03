import { McpServer, ResourceNotFoundError, ResourceTemplate, preloadSchemas } from '@modelcontextprotocol/server';
import { env as workerEnv } from 'cloudflare:workers';
import { CoreError } from '../contract';
import { originOf } from '../core/auth';
import { superHost } from '../host';
import { EXAMPLE_URI, examples } from './examples';
import { SERVER_INSTRUCTIONS } from './instructions';
import { skills } from './skills';
import { attachTasks } from './tasks';
import { agent, refused, tools } from './tool';
// Each of these adds its tools to the list, in the order `tools/list` gives them.
import './tools/apps';
import './tools/records';
import './tools/scripts';
import './tools/git';
import './tools/account';

// The MCP server: one fresh instance per request, every tool a thin caller of core. It speaks the 2026-07-28 revision
// of the protocol, which has no session and no handshake: each request says who the client is and what it can do, and
// is answered on its own. Requests of the earlier revisions are answered by the same instance through the handler's
// stateless lane (routes.ts).

const env = workerEnv as Env;

// Built while the isolate starts, not during its first request.
preloadSchemas();

const origin = originOf(superHost(env));

/** How long a client may keep what changes only with a deploy: the tool list, the examples, what the server says of itself. */
const HOUR = { ttlMs: 3_600_000 };
/** The same for every user: a shared cache may keep it too. */
const SHARED = { ...HOUR, cacheScope: 'public' } as const;

/** Who this server is, for a client's list of connections. The icons are served by the super host, the server's own origin. */
const INFO = {
  name: 'handroll',
  title: 'Handroll',
  version: '2.0.0',
  description: 'A personal app platform: small web apps on your phone and the records they keep, built and looked after by your own agent.',
  websiteUrl: origin,
  icons: [
    { src: `${origin}/brand/app-icon-192.png`, mimeType: 'image/png', sizes: ['192x192'] },
    { src: `${origin}/brand/app-icon-512.png`, mimeType: 'image/png', sizes: ['512x512'] },
    { src: `${origin}/brand/app-icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
  ],
};

export async function createServer() {
  const server = new McpServer(INFO, {
    instructions: SERVER_INSTRUCTIONS,
    // Every list is fixed by the deploy: no client needs to hold a stream open for a change that cannot come.
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
    cacheHints: { 'server/discover': SHARED, 'tools/list': SHARED, 'resources/list': SHARED, 'resources/templates/list': SHARED },
  });

  for (const t of tools) {
    server.registerTool(
      t.name,
      { title: t.title, description: t.description, inputSchema: t.input, ...(t.output && { outputSchema: t.output }), annotations: { title: t.title, ...t.annotations }, ...(t.meta && { _meta: t.meta }) },
      async (args, ctx) => {
        try {
          return await t.run(args as never, { actor: agent(), env, ctx });
        } catch (error) {
          if (error instanceof CoreError) return refused(error);
          throw error;
        }
      },
    );
  }

  // The authoring guide as a skill: Skills over MCP.
  (await skills()).attach(server);

  // A call that waits for the owner's approval, followed as a task: the Tasks extension.
  attachTasks(server, env);

  // Ready-made apps: create_app's arguments and the files, as one JSON document per example.
  const exampleUri = (name: string) => EXAMPLE_URI.replace('{name}', name);
  server.registerResource(
    'example',
    new ResourceTemplate(EXAMPLE_URI, { list: async () => ({ resources: Object.values(examples).map((e) => ({ uri: exampleUri(e.name), name: e.name, title: e.app.name, description: e.about, mimeType: 'application/json', annotations: { audience: ['assistant' as const], priority: 0.5 } })) }) }),
    { title: 'Example apps', description: 'Working apps to start from: create_app arguments ("app") and write_app_files files ("files"). Adapt them to what the user asked for.', mimeType: 'application/json', cacheHint: SHARED },
    async (uri, { name }) => {
      const example = examples[String(name)];
      if (!example) throw new ResourceNotFoundError(uri.href, `No example "${name}". List resources to see the examples.`);
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ about: example.about, app: example.app, files: example.files }) }] };
    },
  );

  return server;
}
