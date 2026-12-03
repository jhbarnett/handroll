import { z } from 'zod';
import { LIMITS } from '../../contract';
import { redirectUrl } from '../../core/oauth';
import { push } from '../../core/push';
import { requests } from '../../core/requests';
import { secrets } from '../../core/secrets';
import { FEEDBACK_TYPES, submitFeedback } from '../feedback';
import { slug } from '../schemas';
import { ADDS, READS, appOf, ok, tool } from '../tool';

// What belongs to the owner rather than to one app's files and records: their phone, the keys they saved for other
// services, what they asked for in Handroll's own ask boxes, and notes to the people who build Handroll.

tool({
  name: 'send_notification',
  title: 'Send a notification',
  description: `Send a push notification from an app to the user. It goes to every device where they turned notifications on for that app, and tapping it opens the app at "url". "ttl" and "urgency" say how long a push service may hold it for a device that is off or dozing, and how pressing it is: for a reminder tied to an hour, a short ttl with urgency "high" means it arrives on time or not at all. If they turned them on nowhere, nothing is sent and the result says so; that is not an error. Each app may send ${LIMITS.notifications_per_day} in any 24 hours.`,
  input: z.strictObject({
    app: slug,
    title: z.string().describe('The notification\'s headline, at most 80 characters. Plain words about what happened.'),
    body: z.string().describe('One or two sentences of detail, at most 240 characters.'),
    url: z.string().optional().describe('Where tapping it goes: a path within the app, like "/" or "/recipes/3". Default "/". Not a full URL.'),
    ttl: z.number().int().optional().describe('Whole seconds a push service may hold the notification for a device that is off or dozing, 0 to 86400. Default 86400 (a day). Give a short one (a few minutes) when it is worthless late.'),
    urgency: z.enum(['very-low', 'low', 'normal', 'high']).optional().describe('How pressing it is (RFC 8030). Default "high".'),
  }),
  output: z.looseObject({
    sent: z.number().int().describe('Devices the push services took it for.'),
    devices: z.number().int().describe('Devices that have notifications on for this app. 0 is normal: the user turns them on in the app.'),
    failed: z.number().int(),
    removed: z.number().int().describe('Devices the push services said no longer exist.'),
    message: z.string(),
  }),
  // It reaches the user's devices through their push services, and what is sent cannot be taken back.
  annotations: { ...ADDS, openWorldHint: true },
  run: async ({ app: appSlug, title, body, url, ttl, urgency }, { env, actor }) => {
    const app = await appOf(env, actor, appSlug);
    const { devices, sent, failed, removed } = await push.notify(env, actor, app.id, { title, body, url, ttl, urgency });
    const message =
      devices === 0 ? `Nothing was sent: the user has not turned notifications on for ${app.name} on any device. This is not an error. If it matters, tell them to open the app and turn notifications on there.`
      : sent === 0 ? `Not delivered: the push services did not take it (${failed} failed, ${removed} devices no longer exist). Do not resend straight away.`
      : `Sent to ${sent} ${sent === 1 ? 'device' : 'devices'}.`;
    return ok({ sent, devices, failed, removed, message });
  },
});

tool({
  name: 'list_connector_keys',
  title: 'List connector keys',
  description:
    'List the connector keys and connections the user has set up for outside services, by name and host: never a key or a token. A script uses one by naming it as the "secret" of the "hosts" entry for that same host in change_script_grants. Only the user can save, connect, change or remove one, in Handroll under Settings, "Keys & connected services".',
  input: z.strictObject({}),
  output: z.looseObject({
    keys: z.array(
      z.looseObject({
        name: z.string().describe('What a grant\'s hosts[].secret names.'),
        host: z.string().describe('The one host it is ever sent to.'),
        header: z.string(),
        scheme: z.string().nullable(),
        created: z.number(),
        last_used: z.number().nullable(),
        connection: z
          .looseObject({ scopes: z.string(), connected: z.boolean().describe('false: the service stopped accepting the connection, and requests that need it are refused until the user reconnects it in Settings.'), expires: z.number().nullable(), refreshed: z.number() })
          .optional()
          .describe('Only on a connection: the user signed in to the service (OAuth), and Handroll keeps the access token fresh.'),
      }),
    ),
    redirect_url: z.string().describe('The redirect (callback) URL the user registers with a service before connecting it.'),
  }),
  annotations: READS,
  run: async (_, { env, actor }) => ok({ keys: await secrets.list(env, actor), redirect_url: redirectUrl(env) }),
});

tool({
  name: 'list_user_requests',
  title: 'List what the user asked for',
  description: 'List what the user typed into Handroll\'s own "ask" boxes, newest first: wishes for a new app, and changes they want to an app. The same words usually arrive as their message to you; this returns them whole. If the message names a saved request, find its id here.',
  input: z.strictObject({
    app: slug.optional().describe('Only the requests about this app. Leave it out to get every request.'),
    limit: z.number().int().min(1).max(50).optional().describe('How many to return, newest first. Default 10.'),
  }),
  output: z.looseObject({ requests: z.array(z.looseObject({ id: z.string(), text: z.string().describe('The user\'s words, as typed.'), created: z.number(), app: z.looseObject({ id: z.string(), slug: z.string(), name: z.string() }).nullable().describe('The app it is about; null for a wish for a new app.') })) }),
  annotations: READS,
  run: async ({ app, limit }, { env, actor }) => ok({ requests: await requests.list(env, actor, { appId: app ? (await appOf(env, actor, app)).id : undefined, limit }) }),
});

tool({
  name: 'submit_feedback',
  title: 'Send feedback about Handroll',
  description: 'Send a note about Handroll itself to the people who build it: something that blocked you, misled you or led nowhere, or an idea that would make it better. The user reads these.',
  input: z.strictObject({
    type: z.enum(FEEDBACK_TYPES).describe('"blocker": you could not do what was asked. "pitfall": it worked but something misled you. "dead_end": an approach that looked right and was not. "idea": something that would make Handroll better.'),
    message: z.string().min(1).max(4000).describe('What happened, what you expected, and what you did about it. Specific enough to act on without this conversation. No secrets or personal data.'),
    app: slug.optional().describe('The slug of the app this is about, if any.'),
  }),
  output: z.looseObject({ id: z.string() }),
  annotations: ADDS,
  run: async ({ type, message, app }, { env, actor }) => ok(await submitFeedback(env, actor, { type, message, appId: app ? (await appOf(env, actor, app)).id : null })),
});
