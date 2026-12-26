import { useState, useSyncExternalStore } from 'react';
import type { SharedClient } from '../../client/shared';
import type { InvitationResponse } from '../../contracts/sync';
import type { Group, Ledger } from '../../contracts/ledger';
import { inviteToken } from '../../contracts/sync';
import { Form } from '../../ui/form';
import { Sheet } from '../../ui/elements';

type ResponseProps = { client: SharedClient; refresh: () => void };

export function InvitationActions({ client, refresh, id, cancel = false }: ResponseProps & { id: string; cancel?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function respond(decision: InvitationResponse['decision']) {
    setBusy(true); setError('');
    try { await client.respond(id, decision); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t update the invitation.');
      setBusy(false);
    } finally { refresh(); }
  }
  return <div className="people-actions">
    {cancel ? <button className="text-action" disabled={busy} onClick={() => void respond('cancel')}>Cancel invite</button>
      : <>
        <button className="primary" disabled={busy} onClick={() => void respond('join')}>Join group</button>
        <button className="text-action" disabled={busy} onClick={() => void respond('decline')}>Decline</button>
      </>}
    {error && <small className="error" role="alert">{error}</small>}
  </div>;
}

export function GroupInvitations({ invites, ...actions }: ResponseProps & { invites: NonNullable<Ledger['groupInvites']> }) {
  return <section className="panel group-invitations" aria-label="Group invitations">
    {invites.map(invite => <div className="row people-row" key={invite.id}>
      <div className="row-content">
        <strong>{invite.inviter} invited you to {invite.groupName}</strong>
        <small>Join to share your display name and see the group’s full history. Expires {new Date(invite.expiresAt).toLocaleDateString()}.</small>
      </div>
      <InvitationActions id={invite.id} {...actions}/>
    </div>)}
  </section>;
}

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

export function useInviteLink() {
  return useSyncExternalStore(subscribe, () => {
    const parsed = inviteToken.safeParse(new URLSearchParams(location.hash.slice(1)).get('invite'));
    return parsed.success ? parsed.data : null;
  }, () => null);
}

export function clearInviteLink() {
  history.replaceState(history.state, '', location.pathname + location.search);
  window.dispatchEvent(new Event('hashchange'));
}

export function ClaimInvite({ token, client, joined }: { token: string; client: SharedClient; joined: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Sheet title="Confirm group invite" close={clearInviteLink} busy={busy}>
    <Form label="Join group" submit={async () => {
      setBusy(true);
      try { await client.claim(token); joined(); }
      finally { setBusy(false); }
    }}>
      <p>Joining links this account to the invited member’s slot and gives you access to the group’s past expenses and payments.</p>
      <p className="hint">Only continue if you recognize who sent you the invite. Each link can be used once.</p>
    </Form>
  </Sheet>;
}

export function ManageInvite({ group, memberId, client, refresh }: {
  group: Group; memberId: string; client: SharedClient; refresh: () => void;
}) {
  const [issued, setIssued] = useState<{ token: string; expiresAt: string }>();
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState('');
  const target = { groupId: group.id, memberId };
  const existing = group.issuedInvites?.find(i => i.memberId === memberId);
  const member = group.members.find(m => m.id === memberId);
  const link = issued ? `${location.origin}/#invite=${issued.token}` : null;

  return <Form label={existing || issued ? 'Replace link' : 'Create invite link'} disabled={revoking}
    submit={async () => {
      setCopied(false); setError(''); setIssuing(true);
      try { setIssued(await client.issue(target)); refresh(); }
      finally { setIssuing(false); }
    }}>
    <p>This link lets someone claim {member?.name}’s slot and see the group’s full history. Share it privately. It expires in 24 hours.</p>
    {link && <>
      <label>Invite link<input className="min-w-0" readOnly value={link} onFocus={e => e.target.select()}/></label>
      <button type="button" className="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setCopied(true); }
        catch { setError('Select the invite link to copy it manually.'); }
      }}>Copy link</button>
      {copied && <p role="status">Invite link copied.</p>}
    </>}
    {existing && <p className="hint">Current link expires {new Date(existing.expiresAt).toLocaleString()}.</p>}
    {(existing || issued) && <button type="button" className="secondary" disabled={issuing || revoking} onClick={async () => {
      setError(''); setRevoking(true);
      try { await client.revoke(target); setIssued(undefined); setCopied(false); refresh(); }
      catch (error) { setError(error instanceof Error ? error.message : 'Couldn’t revoke the link.'); }
      finally { setRevoking(false); }
    }}>{revoking ? 'Revoking…' : 'Revoke current link'}</button>}
    {error && <p role="alert" className="error">{error}</p>}
  </Form>;
}
