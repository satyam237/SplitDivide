import { describe, expect, it } from 'vitest';
import type { PublicProfile } from '../contracts/social';
import { seedDirectory } from '../fixtures/social';
import { emptyPublicProfile } from '../contracts/social';
import { listFriends, personKey, profileRows } from './social';
import { preview } from '../fixtures/preview';

describe('social helpers', () => {
  it('merges the same friend across groups and excludes the viewer', () => {
    const groups = preview().groups;
    const friends = listFriends(groups);
    expect(friends.map(friend => friend.name)).toEqual(['Aditi', 'Aman', 'Dev', 'Nisha', 'Priya', 'Rahul']);
    expect(friends.find(friend => friend.key === 'nisha')?.groups.map(group => group.name)).toEqual(['Flat 302', 'Dinner club']);
    expect(friends.some(friend => friend.key === personKey('Satyam'))).toBe(false);
  });

  it('normalizes names consistently for directory keys', () => {
    expect(personKey('  Rahul   Sharma ')).toBe('rahul sharma');
    expect(personKey('Rahul')).toBe(personKey(' rahul '));
  });

  it('blanks hidden or missing profile values so they cannot be rendered', () => {
    const profile: PublicProfile = {
      username: 'rahul_s', email: 'hidden@example.test', phone: '',
      visibility: { name: 'public', username: 'public', email: 'private', phone: 'public' },
      provided: { username: true, email: true, phone: false },
    };
    const rows = profileRows('Rahul', profile);
    expect(rows).toEqual([
      { field: 'name', label: 'Name', value: 'Rahul', provided: true, visible: true },
      { field: 'username', label: 'Username', value: 'rahul_s', provided: true, visible: true },
      { field: 'email', label: 'Email', value: '', provided: true, visible: false },
      { field: 'phone', label: 'Phone', value: '', provided: false, visible: false },
    ]);
    expect(JSON.stringify(rows)).not.toContain('hidden@example.test');
  });

  it('uses a private empty profile when a friend has not shared details', () => {
    expect(seedDirectory['new-person'] ?? emptyPublicProfile()).toEqual({
      username: '', email: '', phone: '',
      visibility: { name: 'private', username: 'private', email: 'private', phone: 'private' },
      provided: { username: false, email: false, phone: false },
    });
  });
});
