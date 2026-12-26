import { describe, expect, it } from 'vitest';
import { preview } from '../fixtures/preview';
import { apply } from './apply';
import { expenseNotices, noticeKey, unreadNotices } from './expense-notices';

function revised() {
  const initial = preview();
  const group = initial.groups[0];
  const hotel = group.entries.find(entry => entry.kind === 'expense' && entry.description === 'Hotel stay');
  if (!hotel || hotel.kind !== 'expense') throw new Error('Missing hotel fixture');
  const next = apply(initial, {
    type: 'reviseExpense', groupId: group.id, revision: group.revision,
    id: hotel.id, version: hotel.version, description: hotel.description,
    category: hotel.category, amount: 330_000, date: hotel.date,
    payerId: hotel.payerId, method: 'exact',
    shares: group.members.map(member => ({ memberId: member.id, amount: 110_000 })),
  }, 'correction');
  return { initial, next, group: next.groups[0] };
}

describe('expense correction notices', () => {
  it('shows the payer and every changed participant their amount and share differences', () => {
    const { next, group } = revised();
    const owner = expenseNotices(next.groups);
    expect(owner).toHaveLength(1);
    expect(owner[0]).toMatchObject({
      amountBefore: 300_000, amountAfter: 330_000, balanceImpact: 20_000,
      shareChanges: [
        { memberId: group.viewerId, before: 100_000, after: 110_000 },
        { memberId: group.members[1].id, before: 100_000, after: 110_000 },
        { memberId: group.members[2].id, before: 100_000, after: 110_000 },
      ],
    });
    const member = expenseNotices([{ ...group, viewerId: group.members[1].id }]);
    expect(member[0].balanceImpact).toBe(-10_000);
  });

  it('notifies only involved participants and tracks dismissal per group member', () => {
    const { next, group } = revised();
    expect(expenseNotices([{ ...group, viewerId: 'unrelated-member' }])).toEqual([]);
    const owner = expenseNotices(next.groups)[0];
    const key = noticeKey(owner.group, owner);
    expect(unreadNotices([owner], {})).toHaveLength(1);
    expect(unreadNotices([owner], { [key]: 2 })).toEqual([]);
    expect(unreadNotices([owner], { [key]: 1 })).toHaveLength(1);
  });

  it('shows the changed amount paid and the actor who edited the bill', () => {
    const { next, group } = revised();
    expect(expenseNotices(next.groups)[0].payerChanges).toEqual([
      { memberId: group.viewerId, before: 300_000, after: 330_000 },
    ]);
    expect(expenseNotices([{ ...group, viewerId: group.members[2].id }])[0].revision.actorId).toBe(group.viewerId);
  });
});
