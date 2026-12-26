import type { Group } from '../contracts/ledger';
import {
  profileFields, type ProfileField, type PublicProfile,
} from '../contracts/social';

export function personKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

export type FriendSummary = {
  key: string;
  name: string;
  groups: Group[];
};

/**
 * Friends are the unique people you share a group with. The same person is
 * merged across groups by normalized name so common groups can be listed.
 */
export function listFriends(groups: Group[]): FriendSummary[] {
  const friends = new Map<string, FriendSummary>();
  for (const group of groups) {
    for (const member of group.members) {
      if (member.id === group.viewerId) continue;
      const key = personKey(member.name);
      if (!key) continue;
      let friend = friends.get(key);
      if (!friend) {
        friend = { key, name: member.name, groups: [] };
        friends.set(key, friend);
      }
      if (!friend.groups.some(item => item.id === group.id)) friend.groups.push(group);
    }
  }
  return [...friends.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
}

export type ProfileRow = {
  field: ProfileField;
  label: string;
  value: string;
  provided: boolean;
  visible: boolean;
};

const labels: Record<ProfileField, string> = {
  name: 'Name', username: 'Username', email: 'Email', phone: 'Phone',
};

/**
 * Profile rows for display. The value for a hidden or missing field is blanked
 * here so a rendering bug cannot leak data the person chose to keep private.
 */
export function profileRows(name: string, profile: PublicProfile): ProfileRow[] {
  const values: Record<ProfileField, string> = {
    name, username: profile.username, email: profile.email, phone: profile.phone,
  };
  return profileFields.map(field => {
    const raw = values[field].trim();
    const provided = field === 'name'
      ? raw.length > 0
      : (profile.provided[field] || raw.length > 0);
    const visible = raw.length > 0 && profile.visibility[field] === 'public';
    return { field, label: labels[field], value: visible ? raw : '', provided, visible };
  });
}
