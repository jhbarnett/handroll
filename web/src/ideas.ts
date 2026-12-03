// The ideas on Explore are content, not code: /ideas.json holds the words and /ideas/<slug>.svg the logo of each.
// Both are static files, so adding an idea adds nothing to the super app's JavaScript.

/**
 * What Explore says above the ideas. An app here is made for one person and kept for as long as they want it:
 * that is the claim, so the words never call an app small or measure it against an app store.
 */
export const PITCH = {
  title: 'Made to order',
  line: 'From a quiz for one evening to the budget you keep for years. Your agent builds any of these for you alone, and you keep it for as long as it is useful.',
};

/** The shelves Explore sorts its ideas onto, in the order shown: the staples and the games first, then by how long an app is for. */
export const SHELVES = [
  { id: 'daily', label: 'For every day', line: 'The staples, with no adverts, changed whenever you ask.' },
  { id: 'fun', label: 'For fun', line: 'Games with nothing to sell you.' },
  { id: 'day', label: 'For a day', line: 'Used once, and worth it.' },
  { id: 'season', label: 'For a season', line: 'There while you need it, then gone.' },
  { id: 'keeps', label: 'For keeps', line: 'Yours for good, and nobody else’s.' },
] as const;
export type Shelf = (typeof SHELVES)[number]['id'];

/** `ask` is a first message for your agent, which you can change before asking. */
export interface Idea { slug: string; name: string; shelf: Shelf; about: string; gets: string[]; ask: string }
