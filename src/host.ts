import { LIMITS } from './contract';

export type Host =
  | { kind: 'super' }
  | { kind: 'app'; slug: string; user: string; preview: boolean }
  | { kind: 'unknown' };

type HostVars = Pick<Env, 'BASE_HOST' | 'SUPER_HOST' | 'ENV_SUFFIX'>;
export type OwnHosts = Pick<Env, 'BASE_HOST' | 'SUPER_HOST' | 'RP_ID'>;

// BASE_HOST is the domain every app host is under. SUPER_HOST is the super app's host (also MCP, OAuth and every
// passkey ceremony) and RP_ID the passkey RP ID. With the apps on one registrable domain and the super app on
// another, app code is cross-site to the super app.
// A Handroll that is the only one on its domain sets only BASE_HOST and leaves SUPER_HOST, RP_ID and VAPID_SUBJECT
// empty: the domain is then its super host and RP ID, and its apps are the `--` names under it.
/** The super app's host: SUPER_HOST, or the domain itself. */
export const superHost = (env: Pick<Env, 'BASE_HOST' | 'SUPER_HOST'>) => env.SUPER_HOST || env.BASE_HOST;
/** The passkey RP ID: RP_ID, or the domain without a port. Only the super host runs a WebAuthn ceremony. */
export const rpId = (env: Pick<Env, 'BASE_HOST' | 'RP_ID'>) => env.RP_ID || env.BASE_HOST.split(':')[0];
/** The contact Web Push services see in each VAPID token: VAPID_SUBJECT, or the super app's https URL. */
export const vapidSubject = (env: Pick<Env, 'BASE_HOST' | 'SUPER_HOST' | 'VAPID_SUBJECT'>) => env.VAPID_SUBJECT || `https://${superHost(env).split(':')[0]}`;

const SLUG = /^[a-z][a-z0-9]{1,30}$/;
const RESERVED_SLUGS = new Set(['www', 'stg', 'api', 'mcp', 'preview', 'handroll']);
const PREVIEW = '--preview';
const SEPARATOR = '--';

/** A username: 2 to 16 lowercase letters and digits, starting with a letter. So it never holds a hyphen, like a slug. */
export const USERNAME = /^[a-z][a-z0-9]{1,15}$/;
/** Names nobody can pick. */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set(['preview', 'stg', 'www', 'api', 'mcp', 'admin', 'handroll']);

/** Whether `slug` can name an app: 2 to 31 lowercase letters and digits, starting with a letter, and not reserved. */
export const isSlug = (slug: unknown): slug is string => typeof slug === 'string' && SLUG.test(slug) && !RESERVED_SLUGS.has(slug);

/**
 * The host of one owner's app: `<slug>--<user>${ENV_SUFFIX}.${BASE_HOST}`, or with `--preview` after the user for
 * its draft. The one place a host is spelled; `parseHost` reads it back.
 */
export const appHost = (env: Pick<Env, 'BASE_HOST' | 'ENV_SUFFIX'>, slug: string, user: string, preview = false) =>
  `${slug}${SEPARATOR}${user}${preview ? PREVIEW : ''}${env.ENV_SUFFIX}.${env.BASE_HOST}`;

// super: superHost(env); an app: appHost(). The label reads right to left: ENV_SUFFIX, then --preview, then
// exactly a slug and a username around one `--`.
export function parseHost(host: string, env: HostVars): Host {
  host = host.toLowerCase();
  if (host === superHost(env)) return { kind: 'super' };
  const tail = `${env.ENV_SUFFIX}.${env.BASE_HOST}`;
  if (!host.endsWith(tail)) return { kind: 'unknown' };
  let label = host.slice(0, -tail.length);
  const preview = label.endsWith(PREVIEW);
  if (preview) label = label.slice(0, -PREVIEW.length);
  const [slug, user, ...rest] = label.split(SEPARATOR);
  if (rest.length || !isSlug(slug) || user === undefined || !USERNAME.test(user)) return { kind: 'unknown' };
  return { kind: 'app', slug, user, preview };
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PRIVATE_TLDS = new Set(['localhost', 'local', 'internal']);

/** The hostname the WHATWG URL parser reads `host` as, or null when it reads none. */
function parsedHostname(host: string): string | null {
  try {
    return new URL(`https://${host}`).hostname;
  } catch {
    return null;
  }
}

/**
 * Whether `host` is a name a script may reach and a connector key may be bound to (the rule of `HostGrant.host`):
 * an exact lowercase DNS name of two labels or more, with no scheme, port, path, wildcard or IP literal, that is
 * neither a private name nor a host of this Handroll: not the apps' domain, the super host or the RP ID, nor any
 * name under one of them. The RP ID is there because it is the domain the super host is on: where a second
 * environment's super host is a name under that domain, a script there must not reach the domain itself either.
 *
 * The URL parser has the last word on what is a name, since it is what reads the host of a script's request: `host`
 * must be exactly the hostname it gives back. It turns every spelling of an IPv4 address ("127.1", "0x7f.0.0.1",
 * "1.2.3.0x4") into four decimal parts, which the all-digit last label then refuses, and it reads no hostname at
 * all from a name whose last label is a number but which is not an address. An `xn--` label passes as the ASCII
 * label it is: that is how a name outside ASCII exists in DNS, and it is always shown as written, never decoded.
 */
export function isOutsideHost(host: unknown, env: OwnHosts): host is string {
  if (typeof host !== 'string' || host.length > 253) return false;
  const labels = host.split('.');
  const tld = labels[labels.length - 1];
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  if (parsedHostname(host) !== host) return false;
  if (!/[a-z]/.test(tld) || PRIVATE_TLDS.has(tld)) return false; // an all-digit last label is an IPv4 address
  const own = [env.BASE_HOST, superHost(env), rpId(env)].map((name) => name.split(':')[0]);
  return !own.some((name) => host === name || host.endsWith(`.${name}`));
}

const TOKEN_PATH = /^(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)+$/; // segments of URL path characters: no `%`, `?`, `#`, `\` or empty segment

/**
 * Whether `path` is a `HostGrant.token_path` for `host`: a path that begins with `/`, of at most
 * `LIMITS.token_path_chars` plain URL path characters, with no empty, `.` or `..` segment, no query and no fragment,
 * and that the URL parser reads back unchanged as a path on `host` and nothing else. No `%` either, so no spelling
 * of a dot or a slash can slip past these checks and be undone by a server.
 */
export function isTokenPath(path: unknown, host: string): path is string {
  if (typeof path !== 'string' || path.length > LIMITS.token_path_chars || !TOKEN_PATH.test(path)) return false;
  if (path.split('/').some((segment) => segment === '.' || segment === '..')) return false;
  try {
    const url = new URL(`https://${host}${path}`);
    return url.hostname === host && url.pathname === path && !url.search && !url.hash && !url.username && !url.port;
  } catch {
    return false;
  }
}
