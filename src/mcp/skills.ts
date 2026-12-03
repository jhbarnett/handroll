import { SkillsExtension, memorySkillFiles } from '@modelcontextprotocol/server/ext/skills';
import { env as workerEnv } from 'cloudflare:workers';
import guideSource from '../../client/guide.md?raw';
import { GUIDE_SKILL } from './instructions';
import { appHost } from '../host';

// The authoring guide, served two ways from the one file client/guide.md:
//
// - as the skill "build-a-handroll-app" (Skills over MCP), for clients that load skills: SKILL.md holds the core, and
//   the long parts an app may never need are supporting files the client reads only when the work calls for them;
// - as the tool read_guide, for every other client: the same core, and the same parts by name.
//
// The parts are cut out of the guide by their headings, so the guide stays one document to write and to review.

const env = workerEnv as Env;

/** The parts of the guide that are read on demand, and the heading each one is in client/guide.md. */
const PARTS = {
  scripts: { heading: '## Scripts', about: 'an app\'s server-side `script.js`, which runs on a schedule or when records change: the file, `ctx`, grants, limits, testing, and a worked example. Read it before writing a script.' },
  ai: { heading: '### AI', about: 'a script asking an AI model with `ctx.ai.run`. Read it before a script uses AI.' },
  connectors: { heading: '### Connectors: reaching another service', about: 'a script reaching another service with `fetch`, and the keys and connections the user saves for it. Read it before writing a fetch.' },
  git: { heading: '## Working with git', about: 'working on an app with git (clone, push, `git_sync`) instead of sending files. Read it before the first clone.' },
} as const;

export type GuideSection = keyof typeof PARTS;
export const GUIDE_SECTIONS = Object.keys(PARTS) as [GuideSection, ...GuideSection[]];

const ABOUT = 'Build, change and publish an app on Handroll, the user\'s personal app platform: how to decide an app with the user, the work an agent keeps doing with its records, the files an app is made of, the data client, the component library, the preview cycle, server-side scripts and good practice. Use it before proposing, writing or changing any Handroll app.';

/** The heading a line is, outside code fences: its level, or 0. */
const level = (line: string) => /^(#{1,6}) /.exec(line)?.[1].length ?? 0;

/** Splits `lines` at the section that `heading` opens: up to the next heading of the same or a higher level. */
function cut(lines: string[], heading: string) {
  let fenced = false;
  let start = -1;
  let end = lines.length;
  for (const [i, line] of lines.entries()) {
    if (line.startsWith('```')) fenced = !fenced;
    if (fenced) continue;
    if (start < 0) {
      if (line === heading) start = i;
    } else if (level(line) > 0 && level(line) <= level(heading)) {
      end = i;
      break;
    }
  }
  if (start < 0) throw new Error(`client/guide.md has no heading "${heading}": src/mcp/skills.ts cuts the guide by it`);
  return { part: lines.slice(start, end), rest: [...lines.slice(0, start), ...lines.slice(end)], at: start };
}

/** A part as a document of its own: its first heading becomes the title, and the ones under it move up with it. */
function standalone(part: string[]) {
  const up = level(part[0]) - 1;
  let fenced = false;
  return part
    .map((line) => {
      if (line.startsWith('```')) fenced = !fenced;
      return !fenced && level(line) > 0 ? line.slice(up) : line;
    })
    .join('\n')
    .trim();
}

/** The guide as its core and its parts. `pointer` writes the list that stands where the parts were. */
export function splitGuide(markdown: string, pointer: (section: GuideSection) => string) {
  let lines = markdown.split('\n');
  const parts = {} as Record<GuideSection, string>;
  // The subsections come out of "Scripts" before "Scripts" itself is cut.
  let at = 0;
  for (const section of ['ai', 'connectors', 'scripts', 'git'] as const) {
    const found = cut(lines, PARTS[section].heading);
    parts[section] = standalone(found.part);
    lines = found.rest;
    if (section === 'scripts') at = found.at;
  }
  const more = ['## More, when the app needs it', '', 'These parts of the guide are kept apart, so that you read one only when the work calls for it.', '', ...GUIDE_SECTIONS.map((section) => `- **${section}** (${pointer(section)}): ${PARTS[section].about}`), ''];
  return { core: [...lines.slice(0, at), ...more, ...lines.slice(at)].join('\n').trim(), parts };
}

// The guide names this Handroll's own app hosts, whatever domain it runs on.
const guide = guideSource.replaceAll('{{APP_HOST}}', appHost(env, '<slug>', '<username>')).replaceAll('{{PREVIEW_HOST}}', appHost(env, '<slug>', '<username>', true));

const asTool = splitGuide(guide, (section) => `call \`read_guide\` with section "${section}"`);
const asSkill = splitGuide(guide, (section) => `read \`references/${section}.md\``);

/** What read_guide returns: the core, or one part in full. */
export const guideSection = (section?: GuideSection) => (section ? asTool.parts[section] : asTool.core);

/** The skill's files, by path under the skill's folder. */
export const skillFiles = (): Record<string, string> => ({
  'SKILL.md': `---\nname: ${GUIDE_SKILL}\ndescription: ${JSON.stringify(ABOUT)}\n---\n\n${asSkill.core}\n`,
  ...Object.fromEntries(GUIDE_SECTIONS.map((section) => [`references/${section}.md`, `${asSkill.parts[section]}\n`])),
});

let catalog: Promise<SkillsExtension> | undefined;

/**
 * The skills this server publishes, built once per isolate. Every user gets the same files, and they change only with
 * a deploy, so a client may keep them for an hour and share them.
 */
export const skills = () =>
  (catalog ??= SkillsExtension.load(memorySkillFiles(Object.fromEntries(Object.entries(skillFiles()).map(([path, text]) => [`${GUIDE_SKILL}/${path}`, text]))), { cacheHint: { ttlMs: 3_600_000, cacheScope: 'public' }, strict: true }));
