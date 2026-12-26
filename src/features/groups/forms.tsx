import { useState } from 'react';
import { currencies, themes, type Group, type Save } from '../../contracts/ledger';
import type { Person, SocialClient } from '../../contracts/messaging';
import { canAddMembers, isGroupAdmin } from '../../domain/membership';
import { PeoplePicker } from './people-picker';
import { GroupArt } from '../../ui/elements';
import { Form } from '../../ui/form';

type PeopleProps = { save: Save; groups: Group[]; client?: SocialClient };

type Access = { membersCanAdd: boolean; membersCanEdit: boolean };

function AccessOptions({ value, change }: { value: Access; change: (next: Access) => void }) {
  return <fieldset className="visibility-list">
    <legend>Member permissions</legend>
    <label className="visibility-item">
      <span><strong>Let all members add people</strong>
        <small>Members can add friends and send invitations.</small>
      </span>
      <input type="checkbox" checked={value.membersCanAdd} onChange={e => change({ ...value, membersCanAdd: e.target.checked })}/>
    </label>
    <label className="visibility-item">
      <span><strong>Let all members edit group details</strong>
        <small>Members can change the name, description and photo.</small>
      </span>
      <input type="checkbox" checked={value.membersCanEdit} onChange={e => change({ ...value, membersCanEdit: e.target.checked })}/>
    </label>
    <p className="hint">Only the creator and admins can change permissions or delete the group.</p>
  </fieldset>;
}

export function MemberAccess({ group, save }: { group: Group; save: Save }) {
  const [access, setAccess] = useState({ membersCanAdd: !!group.membersCanAdd, membersCanEdit: !!group.membersCanEdit });
  const [admins, setAdmins] = useState(group.adminIds ?? []);
  if (!isGroupAdmin(group)) return <p className="sheet-body">Only the creator and admins can change permissions.</p>;
  const owner = group.viewerId === group.ownerId;
  return <Form label="Save permissions" submit={() => save({ type: 'setMemberAccess', groupId: group.id,
    revision: group.revision, ...access, adminIds: owner ? admins : undefined })}>
    <AccessOptions value={access} change={setAccess}/>
    {group.membersCanAdd && !access.membersCanAdd && <p className="hint">Turning off additions cancels unused invitations and links from non-admin members.</p>}
    {owner && <fieldset className="visibility-list">
      <legend>Group admins</legend>
      <p className="hint">Admins can add people, edit details, change permissions and delete this group for everyone. Only you can appoint admins.</p>
      {group.adminCandidates?.length ? group.members.filter(m => group.adminCandidates?.includes(m.id)).map(m =>
        <label className="visibility-item" key={m.id}>
          <strong>{m.name}</strong>
          <input type="checkbox" aria-label={`Make ${m.name} an admin`} checked={admins.includes(m.id)}
            onChange={e => setAdmins(e.target.checked ? [...admins, m.id] : admins.filter(id => id !== m.id))}/>
        </label>) : <small>Members can become admins after joining with an account.</small>}
    </fieldset>}
  </Form>;
}

export function NewGroup({ save, profile, client, groups }: PeopleProps & { profile: string }) {
  const [selected, select] = useState<Person[]>([]);
  const [access, setAccess] = useState({ membersCanAdd: false, membersCanEdit: false });
  const [name, setName] = useState('');
  const [friends, setFriends] = useState('');
  const [theme, setTheme] = useState<Group['theme']>('trip');
  const [currency, setCurrency] = useState<Group['currency']>('INR');
  return <Form label="Create group" submit={() => {
    const names = friends.split(',').map(n => n.trim()).filter(Boolean);
    if (!client) names.push(...selected.map(person => person.name));
    if (names.length + (client ? selected.length : 0) > 49 || names.some(n => n.length > 36)) throw new Error('Use up to 49 names, each 36 characters or fewer.');
    if (new Set([profile, ...names].map(n => n.toLowerCase())).size !== names.length + 1) {
      throw new Error('Use distinct names to tell people apart. You are already included.');
    }
    return save({ type: 'createGroup', name, names, theme, currency, ...access,
      peerIds: client && selected.length ? selected.map(person => person.id) : undefined });
  }}>
    <label>Group name<input required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="Goa trip"/></label>
    <fieldset><legend>Group type</legend><div className="themes">
      {themes.map(item => <button type="button" aria-pressed={theme === item} key={item} onClick={() => setTheme(item)}>
        <GroupArt theme={item}/>{item}
      </button>)}
    </div></fieldset>
    <PeoplePicker client={client} groups={groups} selected={selected} onChange={select}/>
    <label>Friends’ names<input value={friends} onChange={e => setFriends(e.target.value)} placeholder="Rahul, Priya"/>
      <small>Separate names with commas. You ({profile}) are already included.
        {client && ' Typed names create unlinked slots. Share links later from Members.'}</small></label>
    {client && <AccessOptions value={access} change={setAccess}/>}
    <label>Currency<select value={currency} onChange={event => setCurrency(event.target.value as Group['currency'])}>
      {currencies.map(code => <option key={code} value={code}>{code}</option>)}
    </select><small>One currency per group. It locks after the first expense.</small></label>
    <p className="hint">{client ? 'This group syncs to signed-in members.' : 'This preview saves groups only in this browser.'}</p>
  </Form>;
}

export function NewMember({ group, save, client, groups }: PeopleProps & { group: Group }) {
  const [name, setName] = useState('');
  const [selected, select] = useState<Person[]>([]);
  if (!canAddMembers(group)) return <p className="sheet-body">Only the creator and admins can add members now.</p>;
  return <Form label={selected.length > 1 ? `Add ${selected.length} people` : 'Add member'} submit={() => {
    const target = { groupId: group.id, revision: group.revision };
    if (client && selected.length) return save({ type: 'addPeople', ...target, peerIds: selected.map(person => person.id) });
    const value = selected[0]?.name ?? name.trim();
    if (group.members.some(m => !m.removedAt && m.name.toLowerCase() === value.toLowerCase())) throw new Error('Use a name not already in the group.');
    return save({ type: 'addMember', ...target, name: value });
  }}>
    {!name.trim() && <PeoplePicker group={group} client={client} groups={groups} selected={selected} onChange={select}/>}
    {!selected.length && <label>Member name<input required maxLength={36} value={name} onChange={e => setName(e.target.value)} placeholder="Friend’s name"/>
      {client && <small>Or type a name to create an unlinked slot and share an invite link later.</small>}</label>}
    <p className="hint">Adding someone won’t change existing bills.</p>
  </Form>;
}

export function Rename({ profile, save }: { profile: string; save: Save }) {
  const [name, setName] = useState(profile);
  return <Form label="Save name" submit={() => save({ type: 'rename', name })}>
    <label>Display name<input required maxLength={36} value={name} onChange={e => setName(e.target.value)}/></label>
  </Form>;
}
