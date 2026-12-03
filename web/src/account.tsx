// The screens that make or recover an account: join by invite, recover, and picking a username.
import { useEffect, useState } from 'preact/hooks';
import { TERMS_VERSION } from '../../src/contract';
import { codeGroups } from './account-words';
import { call } from './api';
import { Mark } from './mark';
import { register, usePasskey, UsernameField } from './signin';
import { copyText, Heading, Link, Problem, useAction } from './ui';

const BAD_INVITE = 'This invite does not work. Ask the person who sent it for a new one.';

const Screen = ({ children }: { children: preact.ComponentChildren }) => (
  <main class="center">
    <a href="/" aria-label="Handroll home"><Mark big /></a>
    {children}
  </main>
);

/** The recovery code, shown this once, and the way on. */
function Recovery({ code, onDone }: { code: string; onDone: () => void }) {
  const [note, setNote] = useState('');
  const shown = codeGroups(code).join(' ');
  useEffect(() => document.querySelector('h1')?.focus(), []);
  return (
    <Screen>
      <Heading title="Your recovery code" />
      <p>If you ever lose your passkey, this code and your username get you back in, so keep it somewhere safe: it is not shown again.</p>
      <p class="recovery"><code>{shown}</code></p>
      <button type="button" class="plain" onClick={() => void copyText(code).then(() => setNote('Copied.'), () => setNote('Could not copy. Select the code and copy it.'))}>Copy code</button>
      <p class="muted" role="status">{note}</p>
      <button type="button" class="action" onClick={onDone}>Continue to your apps</button>
    </Screen>
  );
}

export function Join({ invite, onDone }: { invite: string; onDone: () => void }) {
  const form = usePasskey(BAD_INVITE);
  const [code, setCode] = useState('');
  const submit = (e: Event) => {
    e.preventDefault();
    const username = new FormData(e.currentTarget as HTMLFormElement).get('username') as string;
    void form.run(async () => setCode((await register<{ recovery_code: string }>('join', { code: invite, username }, { verify: { terms: TERMS_VERSION } })).recovery_code));
  };
  if (code) return <Recovery code={code} onDone={onDone} />;
  return (
    <Screen>
      <Heading title="Join Handroll" />
      <form onSubmit={submit}>
        <p>Pick a username. Then your phone or computer will ask you to create a passkey, which replaces a password.</p>
        <UsernameField error={form.fieldError} />
        <Problem>{form.error}</Problem>
        <button type="submit" class="action" disabled={form.busy}>Create passkey</button>
      </form>
    </Screen>
  );
}

/** A new passkey for an account that exists: with its username and recovery code, or with a recovery invite. */
export function Recover({ invite, onDone }: { invite: string | null; onDone: () => void }) {
  const form = usePasskey(invite ? BAD_INVITE : 'That username and recovery code do not match.');
  const [code, setCode] = useState('');
  const submit = (e: Event) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    const who = invite ? { invite } : { username: (data.get('username') as string).trim(), code: (data.get('code') as string).trim() };
    void form.run(async () => setCode((await register<{ recovery_code: string }>('recover', who)).recovery_code));
  };
  if (code) return <Recovery code={code} onDone={onDone} />;
  return (
    <Screen>
      <Heading title="Get back in" />
      <form onSubmit={submit}>
        {invite ? (
          <p>Your phone or computer will ask you to create a new passkey for your account.</p>
        ) : (
          <>
            <p>Enter your username and recovery code. Then your phone or computer will ask you to create a new passkey.</p>
            <label for="username">Username</label>
            <input id="username" name="username" type="text" required autocomplete="username" autocapitalize="none" autoCorrect="off" spellcheck={false} />
            <label for="recovery">Recovery code</label>
            <input id="recovery" name="code" type="text" required autocomplete="off" autocapitalize="none" autoCorrect="off" spellcheck={false} />
          </>
        )}
        <Problem>{form.error}</Problem>
        <button type="submit" class="action" disabled={form.busy}>Create passkey</button>
      </form>
      <p class="center-link"><Link to="/">Back to sign in</Link></p>
    </Screen>
  );
}

/** An account with no username yet is asked for one before anything else: its apps have no address until then. */
export function PickUsername({ onDone }: { onDone: () => void }) {
  const act = useAction();
  const [fieldError, setFieldError] = useState('');
  const submit = (e: Event) => {
    e.preventDefault();
    const username = new FormData(e.currentTarget as HTMLFormElement).get('username') as string;
    setFieldError('');
    void act.run(async () => {
      try {
        await call('/s/username', 'POST', { username });
      } catch (e) {
        if ((e as { body?: any }).body?.error?.field !== 'username') throw e;
        return setFieldError((e as Error).message);
      }
      onDone();
    });
  };
  return (
    <Screen>
      <Heading title="Pick your username" />
      <form onSubmit={submit}>
        <p>Your apps need it for their web addresses.</p>
        <UsernameField error={fieldError} />
        <Problem>{act.error}</Problem>
        <button type="submit" class="action" disabled={act.busy}>Save</button>
      </form>
    </Screen>
  );
}
