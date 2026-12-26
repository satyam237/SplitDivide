import { describe, expect, it } from 'vitest';
import { advance, calendar, preferencesKey, reminders, type Draft } from './dates';
import { preview } from '../../fixtures/preview';
import type { PersonalEntry } from '../../contracts/ledger';

const draft: Draft = { groupId: 'goa', expenseId: 'goa-bill-0', date: '2024-01-31', anchor: 31, interval: 'monthly' };

describe('scheduled drafts and reminders', () => {
  it('clamps only short months and preserves the original day across year boundaries', () => {
    const february = advance(draft);
    expect(february.date).toBe('2024-02-29');
    expect(advance(february).date).toBe('2024-03-31');
    expect(advance({ ...draft, date: '2025-01-31' }).date).toBe('2025-02-28');
    expect(advance({ ...draft, date: '2025-12-31' }).date).toBe('2026-01-31');
    expect(advance({ ...draft, date: '2026-12-29', interval: 'weekly' }).date).toBe('2027-01-05');
  });

  it('keeps preview and each account separate, and skips settled or missing records', () => {
    expect(new Set([preferencesKey(), preferencesKey('preview'), preferencesKey('abc')]).size).toBe(3);
    const { groups } = preview();
    const loan: PersonalEntry = { id: 'record', version: 1, createdAt: '2024-01-31T00:00:00.000Z',
      direction: 'lent', person: 'Ravi', amount: 65000, reason: 'Loan', category: 'Loan',
      date: '2024-01-29', dueDate: '2024-02-13' };
    const items = reminders(groups, [loan, { ...loan, settledAt: '2024-02-10T00:00:00.000Z' },
      { ...loan, dueDate: null }], [draft, { ...draft, expenseId: 'missing' }]);
    expect(items.map(item => item.date)).toEqual(['2024-01-31', '2024-02-13']);
    expect(reminders([], [], [draft])).toEqual([]);
    const ics = calendar(items);
    expect(ics).toContain('DTSTART:20240213T090000\r\n');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics).not.toMatch(/Ravi|goa|65000|Airport cab|record/i);
  });
});
