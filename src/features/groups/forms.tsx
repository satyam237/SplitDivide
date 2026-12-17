import { useState } from 'react';
import { currencies, themes, type Group, type Save } from '../../contracts/ledger';
import { GroupArt } from '../../ui/elements';
import { Form } from '../../ui/form';

export function NewGroup({ save, profile, shared = false }: { save: Save; profile: string; shared?: boolean }) {
  const [name, setName] = useState('');
  const [friends, setFriends] = useState('');
  const [theme, setTheme] = useState<Group['theme']>('trip');
  const [currency, setCurrency] = useState<Group['currency']>('INR');
  return <Form label="Create group" submit={() => {
    const names = friends.split(',').map(n => n.trim()).filter(Boolean);
    if (names.length > 49 || names.some(n => n.length > 36)) throw new Error('Use up to 49 names, each 36 characters or fewer.');
    if (new Set([profile, ...names].map(n => n.toLowerCase())).size !== names.length + 1) {
      throw new Error('Use distinct names to tell people apart. You are already included.');
    }
    return save({ type: 'createGroup', name, names, theme, currency });
  }}>
    <label>Group name<input required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="Goa trip"/></label>
    <fieldset><legend>Group type</legend><div className="themes">
      {themes.map(item => <button type="button" aria-pressed={theme === item} key={item} onClick={() => setTheme(item)}>
        <GroupArt theme={item}/>{item}
      </button>)}
    </div></fieldset>
    <label>Friends’ names<input value={friends} onChange={e => setFriends(e.target.value)} placeholder="Rahul, Priya"/>
      <small>Separate names with commas. You ({profile}) are already included.</small></label>
    <label>Currency<select value={currency} onChange={event => setCurrency(event.target.value as Group['currency'])}>
      {currencies.map(code => <option key={code} value={code}>{code}</option>)}
    </select><small>One currency per group. It locks after the first expense.</small></label>
    <p className="hint">{shared ? 'This group syncs to signed-in members.' : 'This preview saves groups only in this browser.'}</p>
  </Form>;
}

export function NewMember({ group, save }: { group: Group; save: Save }) {
  const [name, setName] = useState('');
  return <Form label="Add member" submit={() => {
    if (group.members.some(m => m.name.toLowerCase() === name.trim().toLowerCase())) throw new Error('Use a name not already in the group.');
    return save({ type: 'addMember', groupId: group.id, revision: group.revision, name });
  }}>
    <label>Member name<input required maxLength={36} value={name} onChange={e => setName(e.target.value)} placeholder="Friend’s name"/></label>
    <p className="hint">Adding someone won’t change existing bills.</p>
  </Form>;
}

export function Rename({ profile, save }: { profile: string; save: Save }) {
  const [name, setName] = useState(profile);
  return <Form label="Save name" submit={() => save({ type: 'rename', name })}>
    <label>Display name<input required maxLength={36} value={name} onChange={e => setName(e.target.value)}/></label>
  </Form>;
}
