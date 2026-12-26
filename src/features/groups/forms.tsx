import { useState } from 'react';
import { currencies, themes, type Group, type Save } from '../../contracts/ledger';
import type { Person, SocialClient } from '../../contracts/messaging';
import { canAddMembers } from '../../domain/membership';
import { PeoplePicker } from './people-picker';
import { GroupArt } from '../../ui/elements';
import { Form } from '../../ui/form';

type PeopleProps = { save: Save; groups: Group[]; client?: SocialClient };

function AccessOption({ value, change }: { value: boolean; change: (enabled: boolean) => void }) {
  return <label className="visibility-item">
    <span><strong>Let all members add people</strong>
      <small>Members can add their friends and invite others. Only you can remove members or change this setting.</small>
    </span>
    <input type="checkbox" checked={value} onChange={e => change(e.target.checked)}/>
  </label>;
}

export function MemberAccess({ group, save }: { group: Group; save: Save }) {
  const [enabled, setEnabled] = useState(!!group.membersCanAdd);
  return <Form label="Save permissions" submit={() => save({ type: 'setMemberAccess', groupId: group.id,
    revision: group.revision, membersCanAdd: enabled })}>
    <AccessOption value={enabled} change={setEnabled}/>
    {group.membersCanAdd && !enabled && <p className="hint">Turning this off also cancels unused invitations and links issued by other members.</p>}
  </Form>;
}

export function NewGroup({ save, profile, client, groups }: PeopleProps & { profile: string }) {
  const [selected, select] = useState<Person[]>([]);
  const [membersCanAdd, setMembersCanAdd] = useState(false);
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
    return save({ type: 'createGroup', name, names, theme, currency, membersCanAdd,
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
    {client && <AccessOption value={membersCanAdd} change={setMembersCanAdd}/>}
    <label>Currency<select value={currency} onChange={event => setCurrency(event.target.value as Group['currency'])}>
      {currencies.map(code => <option key={code} value={code}>{code}</option>)}
    </select><small>One currency per group. It locks after the first expense.</small></label>
    <p className="hint">{client ? 'This group syncs to signed-in members.' : 'This preview saves groups only in this browser.'}</p>
  </Form>;
}

export function GroupSettings({ group, save }: { group: Group; save: Save }) {
  const initial = group.expenseRounding?.mode ?? 'none';
  const [enabled, setEnabled] = useState(initial !== 'none');
  const [direction, setDirection] = useState<'up' | 'down'>(initial === 'up' ? 'up' : 'down');
  const mode = enabled ? direction : 'none';
  return <Form label="Save settings" disabled={mode === initial} submit={() =>
    save({ type: 'setExpenseRounding', groupId: group.id, revision: group.revision, mode })}>
    <fieldset>
      <legend>{group.name}</legend>
      <label className="checkbox-row"><input type="checkbox" role="switch" checked={enabled}
        onChange={event => setEnabled(event.target.checked)}/>Round new expenses</label>
      {enabled && <div className="segments">
        <button type="button" aria-pressed={direction === 'up'} onClick={() => setDirection('up')}>Round up</button>
        <button type="button" aria-pressed={direction === 'down'} onClick={() => setDirection('down')}>Round down</button>
      </div>}
      <p className="hint">{enabled
        ? 'Round each person’s share independently to whole units. The bill stays unchanged; any difference is a separate adjustment to the first payer’s balance.'
        : 'Keep shares exact to two decimal places.'}</p>
    </fieldset>
    <p className="hint">This sets the default for everyone in the group. You can change it on each expense. Existing expenses won’t change.</p>
  </Form>;
}

export function NewMember({ group, save, client, groups }: PeopleProps & { group: Group }) {
  const [name, setName] = useState('');
  const [selected, select] = useState<Person[]>([]);
  if (!canAddMembers(group)) return <p className="sheet-body">Only the owner can add members now.</p>;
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
