import { describe, expect, it } from 'vitest';
import type { Group } from '../contracts/ledger';
import type { SocialPeer } from '../contracts/messaging';
import { emptyPublicProfile } from '../contracts/social';
import { balanceHighlights, reminderEmail } from './balance-highlights';

const createdAt = '2026-01-01T00:00:00.000Z';
const base = { date: '2026-01-01', createdAt, creatorId: 'me', version: 1 };
function pair(id: string, name: string, amount: number, currency: Group['currency'] = 'INR', outgoing = false): Group {
  const other = `${id}-2`;
  return {
    id, name: `Group ${id}`, theme: 'food', currency, sample: false, revision: 1, ownerId: 'me', viewerId: 'me',
    members: [{ id: 'me', name: 'Me' }, { id: other, name }],
    entries: [{ ...base, kind: 'expense', id: `${id}-expense`, description: 'Dinner', category: 'Food',
      amount, payerId: outgoing ? other : 'me', method: 'exact', shares: [{ memberId: outgoing ? 'me' : other, amount }] }],
  };
}

function linked(...groups: Group[]): SocialPeer {
  const profile = emptyPublicProfile();
  return {
    id: 'linked-account', memberships: groups.map(group => ({ groupId: group.id, memberId: group.members[1].id })),
    profile: { ...profile, email: 'alex+split@example.test', visibility: { ...profile.visibility, email: 'public' } },
  };
}

describe('home balance highlights', () => {
  it('ranks both directions independently for each currency', () => {
    const groups = [
      pair('a', 'Alex', 4500), pair('b', 'Bailey', 6000), pair('p', 'Parker', 4000, 'INR', true),
      pair('q', 'Quinn', 2500, 'INR', true), pair('u', 'Uma', 500, 'USD'), pair('r', 'Riley', 300, 'USD'),
    ];
    expect(balanceHighlights(groups)).toMatchObject([
      { currency: 'INR', collect: { name: 'Bailey', amount: 6000 }, pay: { name: 'Parker', amount: 4000 } },
      { currency: 'USD', collect: { name: 'Uma', amount: 500 } },
    ]);
  });

  it('combines linked accounts across groups without merging unlinked members by name', () => {
    const first = pair('a', 'Alex', 3000);
    const second = pair('b', 'Alex', 3500);
    const third = pair('c', 'Alex', 2500);
    const larger = pair('d', 'Bailey', 6000);
    const outgoing = pair('e', 'Alex', 2000, 'INR', true);
    const groups = [first, second, third, larger, outgoing];

    expect(balanceHighlights(groups)[0].collect?.name).toBe('Bailey');
    const [result] = balanceHighlights(groups, [linked(first, second, outgoing)]);
    expect(result.collect).toMatchObject({ name: 'Alex', amount: 6500, groups: [{ id: 'a' }, { id: 'b' }],
      email: 'alex+split@example.test' });
    expect(result.pay).toMatchObject({ name: 'Alex', amount: 2000 });
  });

  it('tracks only remaining payments and ignores voided entries', () => {
    const group = pair('a', 'Alex', 6000);
    group.entries.push(
      { ...base, id: 'partial', kind: 'payment', from: 'a-2', to: 'me', amount: 4200 },
      { ...base, id: 'void', kind: 'payment', from: 'a-2', to: 'me', amount: 1200, voided: { at: createdAt, by: 'me', reason: 'Duplicate' } },
    );
    expect(balanceHighlights([group])[0].collect?.amount).toBe(1800);
    group.entries.push({ ...base, id: 'paid', kind: 'payment', from: 'a-2', to: 'me', amount: 1800 });
    expect(balanceHighlights([group])).toEqual([]);
  });

  it('uses the selected leader route, including collection and payout for a zero-net leader', () => {
    const group = pair('a', 'Alex', 6000);
    group.members.push({ id: 'bailey', name: 'Bailey' });
    group.entries = [{ ...base, id: 'bill', kind: 'expense', description: 'Dinner', category: 'Food',
      amount: 6000, payerId: 'bailey', method: 'exact', shares: [{ memberId: 'a-2', amount: 6000 }] }];
    expect(balanceHighlights([group])).toEqual([]);
    group.settlement = { kind: 'settlementRoute', id: 'route', mode: 'leader', creatorId: 'me', createdAt };
    expect(balanceHighlights([group])[0]).toMatchObject({
      collect: { name: 'Alex', amount: 6000 }, pay: { name: 'Bailey', amount: 6000 },
    });
  });

  it('encodes the recipient and draft, omitting private email addresses', () => {
    const group = pair('a', 'Alex', 4205, 'USD');
    group.name = 'Trip & dinner?';
    const peer = linked(group);
    const draft = new URL(reminderEmail(balanceHighlights([group], [peer])[0].collect!, 'USD'));
    expect(draft.pathname).toBe('alex%2Bsplit@example.test');
    expect(draft.searchParams.get('subject')).toBe('Splitdvide payment reminder');
    expect(draft.searchParams.get('body')).toContain('$42.05 (USD) in Trip & dinner?');

    peer.profile.visibility.email = 'private';
    const noRecipient = reminderEmail(balanceHighlights([group], [peer])[0].collect!, 'USD');
    expect(noRecipient).toMatch(/^mailto:\?subject=/);
    expect(noRecipient).not.toContain('example.test');
  });
});
