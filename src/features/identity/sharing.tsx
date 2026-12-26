import { useState } from 'react';
import { issueInvite, joinGroup } from '../../client/shared';
import type { Group, Member, Save } from '../../contracts/ledger';
import { Form } from '../../ui/form';
import { signOut } from './auth';

export function InviteMember({ group, member }: { group: Group; member: Member }) {
  const [token, setToken] = useState('');
  return token ? <div className="sheet-body">
    <p>Send this one-time code privately to {member.name}. It expires in 24 hours.</p>
    <label>Invitation code<input readOnly value={token} onFocus={event => event.target.select()}/></label>
    <p>Ask them to open You → Join group after signing in.</p>
  </div> : <Form label="Create invitation code" submit={async () => {
    setToken(await issueInvite({ groupId: group.id, memberId: member.id }));
  }}>
    <p>Anyone with this code can join {group.name} as {member.name} and see its entire history. This replaces any previous code for this member.</p>
  </Form>;
}

export function SharedAccount({ profile, save }: { profile: string; save: Save }) {
  const [name, setName] = useState(profile);
  const [token, setToken] = useState('');
  return <section className="profile-panel">
    <div className="panel"><Form label="Save name" disabled={profile === name.trim()} submit={() => save({ type: 'rename', name })}>
      <label>Display name<input required maxLength={36} value={name} onChange={e => setName(e.target.value)}/></label>
    </Form></div>
    <div className="panel"><Form label="Join group" submit={async () => {
      await joinGroup(token.trim());
      window.location.replace('/?view=social');
    }}>
      <label>Invitation code<input required autoComplete="off" value={token} onChange={e => setToken(e.target.value)}/></label>
      <p className="hint">Joining links your account to the invited member and gives you access to the group’s history and future expense updates.</p>
    </Form></div>
    <Form label="Sign out" submit={async () => {
      await signOut();
      window.location.replace('/');
    }}>
      <p className="hint">Signed in to shared groups as {profile}.</p>
    </Form>
  </section>;
}
