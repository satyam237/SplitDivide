import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useSocialState } from '../../client/use-social';
import type { Group } from '../../contracts/ledger';
import type { Person, SocialClient } from '../../contracts/messaging';
import { listFriends, personKey } from '../../domain/social';
import { Avatar } from '../../ui/elements';

type Choice = Person & { source: 'Friend' | 'Group contact' | 'Directory' };
type Props = {
  group?: Group; groups: Group[]; client?: SocialClient;
  selected: Person[]; onChange: (people: Person[]) => void;
};

export function PeoplePicker(props: Props) {
  if (props.client) return <SharedPicker {...props} client={props.client}/>;
  const friends = listFriends(props.groups).filter(friend => !props.group?.members.some(m => personKey(m.name) === friend.key));
  if (!friends.length) return null;
  return <fieldset className="people-picker"><legend>Choose from friends</legend>
    <Choices {...props} options={friends.map(({ key, name }) => ({ id: key, name, username: '', source: 'Friend' }))}/>
  </fieldset>;
}

function SharedPicker(props: Props & { client: SocialClient }) {
  const { client, group } = props;
  const { state, error, refresh } = useSocialState(client);
  const [search, setSearch] = useState('');
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const ready = query.length >= 2 && term === query;
  const results = useQuery({
    queryKey: ['people-search', client.accountId, term], enabled: ready,
    queryFn: ({ signal }) => client.searchPeople(term, signal),
    retry: false, gcTime: 0, networkMode: 'always',
  });
  const peers = state && 'peers' in state ? state.peers : [];
  const excluded = new Set(group?.pendingInvites?.map(invite => invite.peerId));
  const options: Choice[] = [];
  for (const peer of peers) {
    if (excluded.has(peer.id)) continue;
    excluded.add(peer.id);
    if (peer.memberships.some(m => m.groupId === group?.id)) continue;
    const name = peer.name ?? 'Group contact';
    const username = peer.profile.username;
    if ([name, username].some(field => field.toLowerCase().includes(query))) {
      options.push({ id: peer.id, name, username, source: peer.friend ? 'Friend' : 'Group contact' });
    }
  }
  options.sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
  if (ready && state) for (const person of results.data ?? []) {
    if (!excluded.has(person.id)) options.push({ ...person, source: 'Directory' });
  }
  const searching = query.length >= 2 && (!ready || results.isFetching);
  return <fieldset className="people-picker">
    <legend>Friends &amp; directory</legend>
    <input type="search" aria-label="Search friends and directory" autoComplete="off" maxLength={36}
      placeholder="Search by name or @username" value={search} onChange={e => setSearch(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}/>
    <Choices {...props} options={options}/>
    {error || (ready && results.isError) ? <p role="alert" className="error">Couldn’t load people.
      <button type="button" className="text-action" onClick={() => void (error ? refresh() : results.refetch())}>Try again</button>
    </p> : !state || searching ? <p role="status" className="hint">Looking for people…</p>
      : !options.length && <p role="status" className="hint">{ready ? 'No matching people to add.'
        : 'Type at least 2 characters to find public profiles.'}</p>}
    <p className="hint">Friends join directly. Others get an invitation. Everyone who joins can see the full group history.</p>
  </fieldset>;
}

function Choices({ options, selected, onChange, group, client }: Props & { options: Choice[] }) {
  const remove = (id: string) => onChange(selected.filter(item => item.id !== id));
  const limit = !client && group ? 1 : 50 - (group?.members.length ?? 1) - (group?.pendingCount ?? 0);
  return <>
    {!!selected.length && <div className="people-chips">{selected.map(person =>
      <button type="button" key={person.id} aria-label={`Deselect ${person.name}`} onClick={() => remove(person.id)}>
        {person.name}<X size={15} aria-hidden="true"/>
      </button>)}</div>}
    {!!options.length && <div className="people-options">{options.map(person => {
      const checked = selected.some(item => item.id === person.id);
      const handle = person.username && person.name !== '@' + person.username ? ` · @${person.username}` : '';
      return <label key={person.id} className="row">
        <Avatar name={person.name}/>
        <span className="row-content"><strong>{person.name}</strong>{client && <small>
          {person.source}{handle}{person.source !== 'Friend' && ' · Invite'}
        </small>}</span>
        <input type="checkbox" checked={checked} disabled={!checked && selected.length >= limit}
          onChange={() => checked ? remove(person.id) : onChange([...selected, person])}/>
      </label>;
    })}</div>}
  </>;
}
