import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { askUrl } from '../../src/agents';
import { askPointer, askPrompt } from '../../src/mcp/instructions';
import { call, type Agent } from './api';
import { Link, Problem, copyText } from './ui';

// The ask box: what you would like, handed to your own agent as a prompt. The words are saved in Handroll first, then
// the agent opens with the prompt already typed and you send it there. Handroll never calls a model itself.

/** Six openers, rolled one after another above the box. */
export type Phrases = [string, string, string, string, string, string];

export const NEW_APP: Phrases = ['There should be an app for…', 'I keep a spreadsheet just for…', 'I wish I could keep track of…', 'Every week I end up…', 'My family keeps forgetting…', 'I’d happily pay for an app that…'];
export const CHANGE: Phrases = ['I wish this app would…', 'It would be great if it could…', 'It’s a little annoying that…', 'Every time I open it, I…', 'It should remind me to…', 'Could it also…'];

type Target = { id: string; label: string; button: string; open?: (text: string) => string };

// Web apps that take a first message in their address. An agent gets one when it was connected from that web app
// (`opens`, recorded at consent from where the browser went back), whatever it is called. Any other agent gets the
// prompt by copy or share.
const LINKED: Target[] = [
  { id: 'claude', label: 'Claude', button: 'Ask Claude', open: (t) => `https://claude.ai/new?q=${encodeURIComponent(t)}` },
  { id: 'chatgpt', label: 'ChatGPT', button: 'Ask ChatGPT', open: (t) => `https://chatgpt.com/?q=${encodeURIComponent(t)}` },
];
// The same words whoever is connected: a name an agent gave itself never goes on the button.
const COPY: Target = { id: 'copy', label: 'Copy to paste anywhere', button: 'Copy prompt' };
const SHARE: Target = { id: 'share', label: 'Share to another app…', button: 'Share prompt' };

/**
 * Every connected agent, as Settings lists them: first those that can open with the prompt typed, then the others by
 * name, whose prompt is copied to paste into them, then copy for anywhere else. Agents of one name are listed once,
 * as they would all do the same. The share sheet is offered only when no agent has a link: a link gets the prompt to
 * the agent in one tap, and a sheet in several.
 */
function targets(agents: Agent[]): Target[] {
  const linked = LINKED.filter((t) => agents.some((a) => a.opens === t.id));
  const list = [...linked];
  for (const a of agents) {
    if (!a.opens && !list.some((t) => t.label.toLowerCase() === a.name.toLowerCase())) list.push({ id: `agent:${a.id}`, label: a.name, button: COPY.button });
  }
  return [...list, COPY, ...(!linked.length && typeof navigator.share === 'function' ? [SHARE] : [])];
}

const PICK = 'handroll:ask-with';
const remembered = () => {
  try {
    return localStorage.getItem(PICK);
  } catch {
    return null;
  }
};
const remember = (id: string) => {
  try {
    localStorage.setItem(PICK, id);
  } catch {}
};

export function Ask({ id, label, phrases, title, app, agents, initial = '', tone = 'action', wide = false }: {
  id: string;
  /** What the box is for, for screen readers (the rolling openers are decoration). */
  label: string;
  phrases?: Phrases;
  /** A fixed heading instead of the rolling openers. */
  title?: string;
  app?: { id: string; name: string; slug: string };
  /**
   * The connected agents, as the page around the box loaded them: undefined while they load, or when they could not
   * be, and the box then offers copy and share. The box never asks for them again.
   */
  agents: Agent[] | undefined;
  /**
   * What the box starts with, and later words the page puts in it for you. A new value takes the place of the
   * earlier one where that is still in the box as it was put there, whole or below a blank line, so the box follows
   * it; words the person typed are never replaced, and a new value goes below them after a blank line. '' takes the
   * earlier value back out. A page that puts the same words in again, as a fix button tapped twice does, passes them
   * as a new `{ text }`: they come back if they are no longer in the box, and nothing changes if they still are. The
   * box never takes focus by itself: a page that wants it there moves it.
   */
  initial?: string | { text: string };
  tone?: 'action' | 'ink';
  wide?: boolean;
}) {
  const words = typeof initial === 'string' ? initial : initial.text;
  const [text, setText] = useState(words);
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [pick, setPick] = useState(remembered);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const split = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const who = useRef<HTMLDivElement>(null);
  const roll = useRef<HTMLSpanElement>(null);
  const seeded = useRef(words);

  // Words the page puts in the box swap in place of its earlier ones, around whatever the person typed (see `initial`).
  // The first run finds the box as it started, and leaves it so.
  useEffect(() => {
    const before = seeded.current;
    seeded.current = words;
    setNote('');
    setProblem('');
    setText((t) => {
      if (words === before && t.includes(words)) return t;
      const own = before && (t === before || t.endsWith(`\n\n${before}`)) ? t.slice(0, -before.length).trimEnd() : t;
      return !words ? own : own.trim() ? `${own.trimEnd()}\n\n${words}` : words;
    });
  }, [initial]);

  // From the render that opens the menu, before it is painted: it opens below the button, or above it when below would
  // run under the tab bar or off the screen and above it fits under the header. It closes on Escape, handing focus back
  // to the arrow if it was in the menu, and on a tap anywhere else; listening from that render, a quick Escape is not
  // missed.
  useLayoutEffect(() => {
    if (!open) return setUp(false);
    const menu = who.current!.getBoundingClientRect();
    const floor = (document.querySelector('nav')?.getBoundingClientRect().top ?? innerHeight) - 8;
    const ceiling = (document.querySelector('header.bar')?.getBoundingClientRect().bottom ?? 0) + 8;
    setUp(menu.bottom > floor && split.current!.getBoundingClientRect().top - 6 - menu.height >= ceiling);
    const away = (e: Event) => split.current?.contains(e.target as Node) || setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (who.current?.contains(document.activeElement)) more.current?.focus();
      setOpen(false);
    };
    addEventListener('pointerdown', away);
    addEventListener('keydown', esc);
    return () => {
      removeEventListener('pointerdown', away);
      removeEventListener('keydown', esc);
    };
  }, [open]);

  // The openers stop while focus is in the ask box or it holds words (style.css). One caught between two phrases first
  // moves on to the next, so it never stops showing half of each: the loop there shows each phrase for 3 s, still for
  // the first 2.34 s and sliding away after.
  const settle = () => {
    const a = roll.current?.getAnimations()[0];
    const at = Number(a?.currentTime);
    if (at % 3000 > 2340) a!.currentTime = at - (at % 3000) + 3000;
  };

  const list = targets(agents ?? []);
  const target = list.find((t) => t.id === pick) ?? list[0];

  // Everything here runs in the tap itself: browsers only open a tab, copy or share in answer to one.
  const send = (t: Target) => {
    setOpen(false);
    setNote('');
    setProblem('');
    const words = text.trim();
    if (!words) {
      setProblem('Say what you would like first.');
      box.current?.focus();
      return;
    }
    const prompt = askPrompt(words, app);
    // The id is made here, so a link too long for the words can name the saved request in the same tap.
    const id = crypto.randomUUID();
    call('/s/requests', 'POST', { id, text: words, app_id: app?.id ?? null }).catch((e: Error) => setProblem(e.message));
    if (t.open) {
      // A page is not told whether the agent's own app took the link, so the note says what was tried, not what happened.
      window.open(askUrl(t.open, prompt, askPointer(id, app)), '_blank', 'noopener');
      setNote(`Opening ${t.label} with your prompt. Send it there; anything to approve shows up here.`);
    } else if (t.id === 'share') {
      navigator.share({ text: prompt }).catch(() => {});
    } else {
      copyText(prompt).then(() => setNote(`Copied. Paste it into ${t === COPY ? 'your agent' : t.label}.`), () => setNote('Could not copy. Select the text and copy it.'));
    }
  };
  // Choosing only sets what the main button does, and sends nothing: focus goes to that button, or to the box while it
  // is empty, before the menu closes.
  const choose = (t: Target) => {
    setPick(t.id);
    remember(t.id);
    setNote('');
    setProblem('');
    (text.trim() ? main.current : box.current)?.focus();
    setOpen(false);
  };

  return (
    <div class={text.trim().length > 0 ? 'ask typing' : 'ask'} onFocusCapture={settle}>
      {title ? (
        <label id={`${id}-label`} for={id} class="ask-title">{title}</label>
      ) : (
        <>
          <label id={`${id}-label`} for={id} class="hidden">{label}</label>
          <p class="roll" aria-hidden="true">
            <span ref={roll}>{[...phrases!, phrases![0]].map((p, i) => <span key={i}>{p}</span>)}</span>
          </p>
        </>
      )}
      <textarea id={id} ref={box} rows={title ? 4 : 2} maxLength={2000} value={text} placeholder={title ? undefined : 'Finish the thought, however it comes to you'} onInput={(e) => setText(e.currentTarget.value)} />
      <div class={wide ? 'split wide' : 'split'} ref={split}>
        <button type="button" ref={main} class={tone === 'action' ? 'action' : undefined} onClick={() => send(target)}>{target.button}</button>
        <button type="button" ref={more} class={tone === 'action' ? 'action more' : 'more'} aria-label="Choose who to ask" aria-expanded={open} aria-controls={`${id}-who`} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {open && (
          <div id={`${id}-who`} ref={who} class={up ? 'who up' : 'who'}>
            <p class="muted">Who should build it?</p>
            <ul>
              {list.map((t) => (
                <li key={t.id} class={t.id === 'copy' && list[0].id !== 'copy' ? 'apart' : undefined}>
                  <button type="button" class="plain" aria-current={t.id === target.id ? 'true' : undefined} onClick={() => choose(t)}>{t.label}</button>
                </li>
              ))}
            </ul>
            <Link to="/settings#connect">Connect another agent</Link>
          </div>
        )}
      </div>
      <Problem>{problem}</Problem>
      <p class="muted" role="status">{note}</p>
    </div>
  );
}
