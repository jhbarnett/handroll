// The admin's screen: invites, and the people who have accounts. Loaded only for the admin.
import { useState } from 'preact/hooks';
import type { InviteView, PersonView } from '../../src/contract';
import { inviteState } from './admin-words';
import { call } from './api';
import { Back, Confirm, CopyBox, Failed, Heading, Loading, Problem, useAction, useLoad } from './ui';
import { fileSize, when } from './words';

function Invites({ made: count }: { made: number }) {
  const { data, error, reload } = useLoad(() => call<{ invites: InviteView[] }>('/s/admin/invites'), [count]);
  const act = useAction();
  const [link, setLink] = useState('');
  const [revoking, setRevoking] = useState<InviteView | null>(null);
  const make = (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const note = (new FormData(form).get('note') as string).trim();
    setLink('');
    void act.run(async () => {
      const made = await call<{ url: string }>('/s/admin/invites', 'POST', { kind: 'join', note });
      setLink(new URL(made.url, location.origin).href);
      form.reset();
      reload();
    });
  };
  const revoke = (id: string) => act.run(async () => { await call(`/s/admin/invites/${id}`, 'DELETE'); setLink(''); reload(); });
  return (
    <>
      <form onSubmit={make}>
        <label for="invite-note">Who it is for</label>
        <input id="invite-note" name="note" type="text" required maxLength={80} autocomplete="off" />
        <div class="row">
          <button type="submit" class="action" disabled={act.busy}>Make an invite</button>
        </div>
      </form>
      {link && (
        <div class="notice">
          <p>Send this link. It works once and is not shown again.</p>
          <CopyBox value={link} label="Invite link" buttonLabel="Copy link" />
        </div>
      )}
      <Problem>{act.error}</Problem>
      {error ? <Failed error={error} /> : !data ? <Loading /> : !data.invites.length ? <p class="muted">No invites yet.</p> : (
        <ul class="cards">
          {data.invites.map((i) => {
            const state = inviteState(i);
            const name = i.note || 'No note';
            return (
              <li key={i.id}>
                <div>
                  <strong>{name}</strong>
                  <div>{state}</div>
                  <div class="muted">{i.kind === 'recover' ? 'Recovery · ' : ''}Made {when(i.created)}{state === 'Open' ? ` · expires ${when(i.expires)}` : ''}</div>
                </div>
                {state === 'Open' && <button class="danger" disabled={act.busy} aria-label={`Revoke the invite for ${name}`} onClick={() => setRevoking(i)}>Revoke</button>}
              </li>
            );
          })}
        </ul>
      )}
      {revoking && (
        <Confirm title="Revoke this invite?" yes="Revoke" onYes={() => { setRevoking(null); void revoke(revoking.id); }} onNo={() => setRevoking(null)}>
          The link stops working at once.
        </Confirm>
      )}
    </>
  );
}

function People({ onInvite }: { onInvite: () => void }) {
  const { data, error, reload } = useLoad(() => call<{ users: PersonView[] }>('/s/admin/users'));
  const act = useAction();
  const [recovery, setRecovery] = useState<{ username: string; url: string } | null>(null);
  const recover = (p: PersonView) => {
    setRecovery(null);
    void act.run(async () => {
      const made = await call<{ url: string }>('/s/admin/invites', 'POST', { kind: 'recover', note: `Recovery for ${p.username}`, owner: p.id });
      setRecovery({ username: p.username, url: new URL(made.url, location.origin).href });
      onInvite();
    });
  };
  const [suspending, setSuspending] = useState<PersonView | null>(null);
  const suspend = (p: PersonView, on: boolean) => act.run(async () => { await call(`/s/admin/users/${p.id}/suspend`, 'POST', { on }); reload(); });
  if (error) return <Failed error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <ul class="cards">
        {data.users.map((p) => {
          const name = p.username || 'No username yet';
          return (
            <li key={p.id}>
              <div>
                <strong>{name}</strong>
                {p.removed ? <span class="tag">Removed</span> : p.suspended && <span class="tag">Suspended</span>}
                <div class="muted">Joined {when(p.created)}{p.invited_by_username ? ` · invited by ${p.invited_by_username}` : ''}</div>
                <div class="muted">{p.apps} {p.apps === 1 ? 'app' : 'apps'} · {fileSize(p.storage_bytes)} stored</div>
              </div>
              {!p.removed && (
                <div class="row">
                  {p.username && <button class="plain" disabled={act.busy} onClick={() => recover(p)}>Recovery link for {p.username}</button>}
                  {!p.admin && (p.suspended
                    ? <button class="plain" disabled={act.busy} aria-label={`Unsuspend ${name}`} onClick={() => void suspend(p, false)}>Unsuspend</button>
                    : <button class="danger" disabled={act.busy} aria-label={`Suspend ${name}`} onClick={() => setSuspending(p)}>Suspend</button>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {recovery && (
        <div class="notice">
          <p>Send this link to {recovery.username}. It adds a passkey to their account, works once and is not shown again.</p>
          <CopyBox value={recovery.url} label="Recovery link" buttonLabel="Copy link" />
        </div>
      )}
      <Problem>{act.error}</Problem>
      {suspending && (
        <Confirm title={`Suspend ${suspending.username}?`} yes="Suspend" onYes={() => { setSuspending(null); void suspend(suspending, true); }} onNo={() => setSuspending(null)}>
          They are signed out, and their apps and agents stop until you unsuspend them.
        </Confirm>
      )}
    </>
  );
}

export function Admin() {
  // Counts the recovery links made under People, so the invites above are read again.
  const [made, setMade] = useState(0);
  return (
    <>
      <Back to="/settings" name="Settings" />
      <Heading title="Admin" />
      <section aria-labelledby="s-invites">
        <h2 id="s-invites">Invites</h2>
        <Invites made={made} />
      </section>
      <section aria-labelledby="s-people">
        <h2 id="s-people">People</h2>
        <People onInvite={() => setMade((n) => n + 1)} />
      </section>
    </>
  );
}
