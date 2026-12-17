import { MAX_ATTACHMENTS } from '../contracts/attachments';
import type { Command, Entry, Expense, ExpenseAttachment, ExpenseRevision, Group, Guest, Ledger, PaymentEntry, PersonalEntry, Share } from '../contracts/ledger';
import { appendRevision, expenseRevisions, expenseValues } from './expense';
import { allocateRemainder, checkShares, paymentLimit, splitEqual } from './money';
import { localDate } from './dates';

/** Resolve member shares and one-off people together. The payer fronts the one-off total. */
function resolveSplit(command: Extract<Command, { type: 'addExpense' | 'reviseExpense' }>, group: Group,
  previous: Guest[]): { shares: Share[]; guests: Guest[] } {
  const guests = command.guests ?? [];
  if (new Set(guests.map(person => person.id)).size !== guests.length ||
      guests.some(person => group.members.some(member => member.id === person.id))) {
    throw new Error('Check the one-off people.');
  }
  let shares: Share[];
  let resolved: Guest[];
  if (command.method === 'equal') {
    const parts = splitEqual(command.amount, [...command.shares.map(s => s.memberId), ...guests.map(person => person.id)]);
    shares = parts.filter(part => !guests.some(person => person.id === part.memberId));
    resolved = guests.map(person => ({ id: person.id, name: person.name,
      amount: parts.find(part => part.memberId === person.id)?.amount ?? 0 }));
  } else {
    const fronted = guests.reduce((sum, person) => sum + person.amount, 0);
    if (fronted > command.amount) throw new Error('One-off shares can’t exceed the bill.');
    shares = allocateRemainder(command.amount - fronted, command.shares, command.payerId);
    resolved = guests.map(person => ({ id: person.id, name: person.name, amount: person.amount }));
  }
  checkShares(command.amount - resolved.reduce((sum, person) => sum + person.amount, 0), shares, group.members);
  // Keep a payment tick only while that one-off person's amount is unchanged.
  return { shares, guests: resolved.map(person => ({ ...person,
    paidAt: previous.find(old => old.id === person.id && old.amount === person.amount)?.paidAt ?? null })) };
}

function normalizeAttachments(attachments: ExpenseAttachment[] | null | undefined): ExpenseAttachment[] | null {
  if (!attachments?.length) return null;
  if (attachments.length > MAX_ATTACHMENTS || new Set(attachments.map(item => item.id)).size !== attachments.length) {
    throw new Error('Check the attachments.');
  }
  return attachments;
}

function addToGroup(group: Group, command: Extract<Command, { groupId: string }>, id: string): Group {
  if (command.revision !== group.revision) throw new Error('This group changed. Review the new balances and try again.');
  const updated = { ...group, sample: false, revision: group.revision + 1 };
  if (command.type === 'setSettlementRoute') {
    if (group.ownerId !== group.viewerId || !group.members.some(m => m.id === group.ownerId)) {
      throw new Error('Only the group creator can change the settlement route.');
    }
    if ((group.settlement?.mode ?? 'direct') === command.mode) throw new Error('This route is already active.');
    return { ...updated, settlement: {
      kind: 'settlementRoute', id, creatorId: group.viewerId, mode: command.mode, createdAt: new Date().toISOString(),
    } };
  }
  if (command.type === 'addMember') {
    if (group.members.length >= 50) throw new Error('This group already has 50 people.');
    return { ...updated, members: [...group.members, { id, name: command.name }] };
  }
  if (command.type === 'reviseExpense' || command.type === 'voidExpense') {
    const current = group.entries.find((entry): entry is Expense => entry.id === command.id && entry.kind === 'expense');
    if (!current) throw new Error('This expense is no longer in the group.');
    if (current.creatorId !== group.viewerId) throw new Error('Only the person who added this expense can change it.');
    if (current.voided) throw new Error('This expense was already voided.');
    if (current.version !== command.version) throw new Error('This expense changed. Review the latest version before saving.');
    const at = new Date().toISOString();
    const version = current.version + 1;
    const history = expenseRevisions(current);
    if (command.type === 'voidExpense') {
      const entry: Expense = { ...current, version, voided: { at, by: group.viewerId, reason: command.reason } };
      const revision: ExpenseRevision = { ...expenseValues(current), version, action: 'voided', actorId: group.viewerId, at, reason: command.reason };
      return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id
        ? { ...entry, history: appendRevision(history, revision) } : candidate) };
    }
    const { description, amount, category, payerId, method, date } = command;
    if (!group.members.some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const split = resolveSplit(command, group, current.guests ?? []);
    const entry: Expense = { ...current, version, description, amount, category, payerId, method, date,
      shares: split.shares, guests: split.guests,
      attachments: normalizeAttachments(command.attachments ?? current.attachments ?? null) };
    const revision: ExpenseRevision = { ...expenseValues(entry), version, action: 'revised', actorId: group.viewerId, at };
    return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id
      ? { ...entry, history: appendRevision(history, revision) } : candidate) };
  }
  if (command.type === 'voidPayment') {
    const current = group.entries.find((entry): entry is PaymentEntry => entry.id === command.id && entry.kind === 'payment');
    if (!current) throw new Error('This payment is no longer in the group.');
    if (current.creatorId !== group.viewerId) throw new Error('Only the person who recorded this payment can void it.');
    if (current.voided) throw new Error('This payment was already voided.');
    if (current.version !== command.version) throw new Error('This payment changed. Review the latest version before saving.');
    const entry: PaymentEntry = { ...current, version: current.version + 1,
      voided: { at: new Date().toISOString(), by: group.viewerId, reason: command.reason } };
    return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id ? entry : candidate) };
  }
  if (command.type === 'setGuestPaid') {
    const current = group.entries.find((entry): entry is Expense => entry.id === command.id && entry.kind === 'expense');
    if (!current) throw new Error('This expense is no longer in the group.');
    if (current.creatorId !== group.viewerId && current.payerId !== group.viewerId) {
      throw new Error('Only the person who added or paid this bill can update the one-off people.');
    }
    if (current.voided) throw new Error('This expense was already voided.');
    if (current.version !== command.version) throw new Error('This expense changed. Review the latest version before saving.');
    const guests = current.guests ?? [];
    if (!guests.some(person => person.id === command.guestId)) throw new Error('This one-off person is no longer on the bill.');
    const entry: Expense = { ...current, version: current.version + 1,
      guests: guests.map(person => person.id === command.guestId
        ? { ...person, paidAt: command.paid ? new Date().toISOString() : null } : person) };
    return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id ? entry : candidate) };
  }
  const base = { id, creatorId: group.viewerId, createdAt: new Date().toISOString(), version: 1 };
  let entry: Entry;
  if (command.type === 'addExpense') {
    const { description, amount, category, payerId, method, date } = command;
    if (!group.members.some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const split = resolveSplit(command, group, []);
    const values = { description, amount, category, payerId, method, date, shares: split.shares, guests: split.guests,
      attachments: normalizeAttachments(command.attachments) };
    entry = { ...base, kind: 'expense', ...values, voided: null,
      history: [{ ...values, version: 1, action: 'created', actorId: base.creatorId, at: base.createdAt }] };
  } else {
    const { from, to, amount } = command;
    if (![from, to].includes(group.viewerId) || !Number.isSafeInteger(amount) || amount <= 0 ||
        amount > paymentLimit(group, from, to)) throw new Error('Check the payment direction and outstanding balances.');
    entry = { ...base, kind: 'payment', from, to, amount, date: localDate(),
      ...(group.settlement?.mode === 'leader' && { settlementId: group.settlement.id }) };
  }
  return { ...updated, entries: [entry, ...group.entries] };
}

function personalValues(command: Extract<Command, { type: 'addPersonal' | 'revisePersonal' }>) {
  const { direction, person, amount, reason, category, tag, date, dueDate } = command;
  return { direction, person: person ?? null, amount, reason, category, tag: tag ?? null, date, dueDate: dueDate ?? null };
}

/** Apply a validated command to an authorized snapshot. Never mutate the caller's state. */
export function apply(ledger: Ledger, command: Command, operationId: string): Ledger {
  const { profile, groups, personal } = ledger;
  switch (command.type) {
    case 'createGroup': {
      const members = [profile, ...command.names].map((name, i) => ({ id: `${operationId}-${i}`, name }));
      const group: Group = {
        id: operationId, name: command.name, theme: command.theme, currency: 'INR', sample: false,
        viewerId: members[0].id, ownerId: members[0].id, members, entries: [], revision: 0,
      };
      return { profile, groups: [group, ...groups], personal };
    }
    case 'rename':
      return { profile: command.name, groups: groups.map(group => ({ ...group,
        members: group.members.map(m => m.id === group.viewerId ? { ...m, name: command.name } : m),
      })), personal };
    case 'removeSamples':
      return { profile, groups: groups.filter(g => !g.sample), personal };
    case 'addPersonal': {
      const entry: PersonalEntry = { id: operationId, ...personalValues(command),
        createdAt: new Date().toISOString(), version: 1, settledAt: null };
      return { profile, groups, personal: [entry, ...personal] };
    }
    case 'revisePersonal': {
      const current = personal.find(item => item.id === command.id);
      if (!current) throw new Error('This record is no longer here.');
      if (current.version !== command.version) throw new Error('This record changed. Review the latest version before saving.');
      if (current.settledAt && command.direction === 'spent') throw new Error('Reopen this record before changing it to an expense.');
      const entry: PersonalEntry = { ...current, ...personalValues(command), version: current.version + 1 };
      return { profile, groups, personal: personal.map(item => item.id === entry.id ? entry : item) };
    }
    case 'settlePersonal': {
      const current = personal.find(item => item.id === command.id);
      if (!current) throw new Error('This record is no longer here.');
      if (current.version !== command.version) throw new Error('This record changed. Review the latest version before saving.');
      if (current.direction === 'spent') throw new Error('Personal expenses are already paid.');
      const entry: PersonalEntry = { ...current, settledAt: command.settled ? new Date().toISOString() : null,
        version: current.version + 1 };
      return { profile, groups, personal: personal.map(item => item.id === entry.id ? entry : item) };
    }
    case 'deletePersonal': {
      const current = personal.find(item => item.id === command.id);
      if (!current) throw new Error('This record is no longer here.');
      if (current.version !== command.version) throw new Error('This record changed. Review the latest version before saving.');
      return { profile, groups, personal: personal.filter(item => item.id !== command.id) };
    }
    default:
      if (!groups.some(g => g.id === command.groupId)) throw new Error('Group not found.');
      return { profile, groups: groups.map(g => g.id === command.groupId ? addToGroup(g, command, operationId) : g), personal };
  }
}
