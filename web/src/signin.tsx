import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useState } from 'preact/hooks';
import { USERNAME_RULE, usernameProblem } from './account-words';
import { ApiError, call } from './api';
import { Heading, Link, Problem, useAction } from './ui';
import { Mark } from './mark';

// Handroll's own refusals, and a request that never reached it (see `call`), already say what to do. The browser's
// wording, for a cancelled prompt or a passkey it could not use, is not for us to show. A SecurityError is the address:
// the page is open somewhere other than where this Handroll's passkeys belong, so another browser would not help.
// A browser inside another app (the sheet an agent's app opens a link in) often may not use passkeys at all. It
// refuses with the same NotAllowedError as a cancelled prompt, only at once: no one reads a prompt and dismisses
// it within a second, so a refusal that fast is taken to mean no prompt was shown.
const NO_PROMPT_MS = 1000;
const friendly = (e: unknown) =>
  e instanceof ApiError ? e.message
  : e instanceof Error && e.name === 'NotAllowedError' ? ((e as { ms?: number }).ms! < NO_PROMPT_MS ? 'No passkey prompt opened. If this page is inside another app, open it in Safari or Chrome and try again.' : 'That was cancelled. Try again when you are ready.')
  : e instanceof Error && e.name === 'SecurityError' ? 'Passkeys do not work at this address. Open Handroll at the address it was set up on.'
  : 'Your passkey could not be used here. Try again, or open this page in another browser.';

/** Both requests carry `body`; `only` adds what goes with one of them. */
async function ceremony<T>(kind: 'login' | 'enroll' | 'join' | 'recover', body: Record<string, unknown>, ask: (options: any) => Promise<unknown>, only: { options?: object; verify?: object } = {}) {
  const { challenge_id, options } = await call<{ challenge_id: string; options: any }>(`/auth/${kind}/options`, 'POST', { ...body, ...only.options });
  const asked = Date.now();
  const response = await ask(options).catch((e) => {
    throw Object.assign(e, { ms: Date.now() - asked }); // how long the prompt was up, for `friendly`
  });
  return call<T>(`/auth/${kind}/verify`, 'POST', { ...body, ...only.verify, challenge_id, response });
}

/** A ceremony that makes a passkey. */
export const register = <T,>(kind: 'enroll' | 'join' | 'recover', body: Record<string, unknown>, only?: { options?: object; verify?: object }) =>
  ceremony<T>(kind, body, (optionsJSON) => startRegistration({ optionsJSON }), only);

/**
 * Add a passkey while signed in (Settings). A passkey the account already has is asked for first, and that answer goes
 * with the options request, which spends it. `cancelled` words a prompt that was dismissed.
 */
export async function addPasskey(name: string, cancelled: (e: unknown) => never) {
  const { challenge_id, options } = await call<{ challenge_id: string; options: any }>('/auth/enroll/step-up', 'POST');
  const assertion = await startAuthentication({ optionsJSON: options }).catch(cancelled);
  await register('enroll', { name }, { options: { assert_challenge_id: challenge_id, assertion } }).catch(cancelled);
}

/**
 * The state of a form that runs a passkey ceremony. A refusal of the username is told under its field; a 404 is
 * `notFound`, where a form has one answer for it.
 */
export function usePasskey(notFound?: string) {
  const act = useAction();
  const [fieldError, setFieldError] = useState('');
  const run = (fn: () => Promise<unknown>) => {
    setFieldError('');
    return act.run(async () => {
      try {
        await fn();
      } catch (e) {
        if (e instanceof ApiError && e.body?.error?.field === 'username') return setFieldError(e.message);
        throw new Error(notFound && e instanceof ApiError && e.status === 404 ? notFound : friendly(e));
      }
    });
  };
  return { ...act, run, fieldError };
}

/** The field a username is picked in: the rule, what is wrong as it is typed, and the server's refusal under it. */
export function UsernameField({ error }: { error: string }) {
  const [name, setName] = useState('');
  const problem = usernameProblem(name);
  return (
    <>
      <label for="username">Username</label>
      <input id="username" name="username" type="text" required autocomplete="username" autocapitalize="none" autoCorrect="off" spellcheck={false} aria-describedby="username-rule" aria-invalid={!!(problem || error)} value={name} onInput={(e) => setName(e.currentTarget.value)} />
      <p class="muted" id="username-rule">{USERNAME_RULE}</p>
      <p class="muted" role="status">{problem}</p>
      <Problem>{error}</Problem>
    </>
  );
}

export function SignIn({ firstRun, onDone }: { firstRun: boolean; onDone: () => void }) {
  const { busy, error, fieldError, run } = usePasskey();
  const [show, setShow] = useState(false);
  const submit = (e: Event) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    void run(async () => {
      await (firstRun
        ? register('enroll', { setup_secret: (data.get('code') as string).trim(), username: data.get('username') as string })
        : ceremony('login', {}, (optionsJSON) => startAuthentication({ optionsJSON })));
      onDone();
    });
  };
  return (
    <main class="center">
      <a href="/" aria-label="Handroll home"><Mark big /></a>
      {/* The tab reads "Set up · Handroll", not Handroll twice. */}
      {firstRun ? <Heading title="Set up">Set up Handroll</Heading> : <Heading title="Welcome back" />}
      <form onSubmit={submit}>
        {firstRun ? (
          <>
            <p>Enter the setup code you were given and pick a username. Then your phone or computer will ask you to create a passkey, which replaces a password.</p>
            <label for="code">Setup code</label>
            <div class="field-wrap">
              {/* The code is case-sensitive, so a shown code must not be capitalised or corrected as it is typed.
                  autoCorrect is spelt so that Preact sets the attribute: the autocorrect property is a boolean where
                  it exists, and "off" would turn it on. Preact's types refuse a type that switches between text and
                  password, hence the cast. */}
              <input id="code" name="code" type={(show ? 'text' : 'password') as 'text'} autocomplete="off" autocapitalize="off" autoCorrect="off" spellcheck={false} required />
              <button type="button" class="plain" aria-controls="code" onClick={() => setShow((s) => !s)}>{show ? 'Hide code' : 'Show code'}</button>
            </div>
            <UsernameField error={fieldError} />
          </>
        ) : (
          <p>Sign in with the passkey on this phone or computer.</p>
        )}
        <Problem>{error}</Problem>
        <button type="submit" class="action" disabled={busy}>{firstRun ? 'Create my passkey' : 'Sign in with your passkey'}</button>
      </form>
      {!firstRun && (
        <details>
          <summary>Need help signing in?</summary>
          <p class="muted">Signing in on a new device? Choose your phone or another device when the passkey prompt appears, or add a passkey from Settings on a device already signed in. Lost every passkey? <Link to="/recover">Use your recovery code</Link>.</p>
        </details>
      )}
      {!firstRun && <p class="center-link"><Link to="/recover">Use a recovery code</Link></p>}
      <p class="center-link"><Link to="/explore">Browse ideas first</Link></p>
    </main>
  );
}
