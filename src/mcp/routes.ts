import { GrantType, OAuthProvider, getOAuthApi, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { localhostAllowedOrigins } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { env as workerEnv } from 'cloudflare:workers';
import { originOf } from '../core/auth';
import { agentOverLimit, overLimit, tooManyHeaders } from '../core/ratelimit';
import { consentRoutes } from './consent';
import { agentActive, registerGrant, type AgentProps } from './grants';
import { createServer } from './server';
import { superHost } from '../host';

// /mcp, /oauth/* and /.well-known/* on the super host: the OAuth provider in front, the stateless MCP server
// behind its token check, and the consent page for everything else. No Durable Object.

const origin = originOf(superHost(workerEnv as Env));
/** The URL agents connect to. Tokens are bound to it, so two Handrolls on one domain never share a grant. */
export const MCP_URL = `${origin}/mcp`;

/** The one scope: what a connected agent may do is the owner's whole Handroll, held back by the approvals. */
const SCOPE = 'mcp';

/**
 * The MCP endpoint. It answers the 2026-07-28 revision request by request, and the earlier revisions through the
 * handler's stateless lane, with one server definition for both.
 *
 * A browser sends an Origin; an agent does not. A page may call the endpoint only from Handroll's own origin or from
 * this computer (a developer's inspector): any other site's page is refused with 403 before anything is read, as the
 * transport requires. Index.ts has already held the Host to the super host.
 */
const mcp = createMcpHandler(createServer, {
  allowedOriginHostnames: [new URL(origin).hostname, ...localhostAllowedOrigins()],
  onerror: (error) => console.error('mcp', error),
});

/** RFC 6750: why the request was refused, and where a client learns how to get a token that works. */
const challenge = (error: string, description: string) =>
  `Bearer realm="OAuth", error="${error}", error_description="${description}", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`;

const options: OAuthProviderOptions<Env> = {
  apiRoute: '/mcp',
  apiHandler: {
    async fetch(request, env, ctx) {
      const props = ctx.props as AgentProps | undefined;
      // KV may serve a revoked token for a while; the agents row is the immediate cut-off.
      if (!(await agentActive(env, props))) {
        const description = 'This agent was disconnected from Handroll. Connect again to continue.';
        return Response.json({ error: 'invalid_token', error_description: description }, { status: 401, headers: { 'WWW-Authenticate': challenge('invalid_token', description) } });
      }
      // The protocol asks a server to limit how fast its tools can be called. Per agent: one that loops cannot crowd out another.
      if (await agentOverLimit(env, request, props!.agentId!)) {
        return Response.json({ error: 'rate_limited', error_description: 'Too many requests from this agent. Try again in a minute.' }, { status: 429, headers: tooManyHeaders });
      }
      return mcp(request, env, ctx);
    },
  },
  defaultHandler: consentRoutes as ExportedHandler<Env>,
  authorizeEndpoint: '/oauth/authorize',
  tokenEndpoint: '/oauth/token',
  // How a client gets an id, in the order the protocol prefers. A client that publishes a metadata document names
  // itself by that document's https URL: nothing is stored for it and its domain is verified (wrangler.jsonc turns on
  // the compatibility flag the library needs to fetch such a document safely). Registration is the older way, kept
  // for the clients that have nothing else.
  clientIdMetadataDocumentEnabled: true,
  clientRegistrationEndpoint: '/oauth/register',
  scopesSupported: [SCOPE],
  requiredScopes: [SCOPE],
  resourceMetadata: { resource: MCP_URL, resource_name: 'Handroll', bearer_methods_supported: ['header'] },
  // The library names the grant only here, so this is where the agents row is created and its id joins the props.
  async tokenExchangeCallback({ grantType, props, clientId, grantId, env }) {
    if (grantType === GrantType.AUTHORIZATION_CODE) return { newProps: await registerGrant(env, props, clientId, grantId) };
  },
};

export const oauthApi = (env: Env) => getOAuthApi(options, env);

const provider = new OAuthProvider<Env>(options);

// index.ts hands over Hono's view of the execution context, which is the Worker's own under a narrower type.
// Client registration is open to anyone (RFC 7591) and each one is a KV entry, so it is limited per address here,
// before the library sees it.
export const mcpRoutes = {
  async fetch(request: Request, env: Env, ctx: unknown) {
    if (request.method === 'POST' && new URL(request.url).pathname === '/oauth/register' && (await overLimit(env, request, 'signup'))) {
      return Response.json({ error: 'rate_limited', error_description: 'Too many client registrations from this address. Try again in a minute.' }, { status: 429, headers: tooManyHeaders });
    }
    return provider.fetch(request, env, ctx as ExecutionContext);
  },
};
