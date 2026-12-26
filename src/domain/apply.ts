import { MAX_ATTACHMENTS } from '../contracts/attachments';
import type { Command, Entry, Expense, ExpenseAttachment, ExpenseRevision, Group, Guest, Ledger, PayerPart, PaymentEntry, PersonalEntry, ReceiptItem, Share } from '../contracts/ledger';
import { appendRevision, canEditExpense, expenseRevisions, expenseValues } from './expense';
import { activeMembers, allocateRemainder, change, checkShares, paymentLimit, roundSplit, splitEqual } from './money';
import { canAddMembers, canEditGroup, isGroupAdmin, memberLabels } from './membership';
import { localDate } from './dates';
import { earlierPayments } from './money/earlier-payments';
import { canSetExpenseSharePaid, expensePositions, expenseRepayments, expenseTransfers, hasActiveParties,
  nextSharePaymentAmount, repaymentToUndo, sameParties } from './money/expense-payments';

/** Resolve member shares and one-off people together. The payer fronts the one-off total. */
function resolveSplit(command: Extract<Command, { type: 'addExpense' | 'reviseExpense' }>, group: Group,
  current?: Expense) {
  const previous = current?.guests ?? [];
  const guests = command.guests ?? [];
  const rounding = command.rounding ?? (current ? current.rounding : group.expenseRounding?.mode) ?? 'none';
  const active = activeMembers(group);
  if (new Set(guests.map(person => person.id)).size !== guests.length ||
      guests.some(person => active.some(member => member.id === person.id)) ||
      guests.some(person => !person.name.trim() || !Number.isSafeInteger(person.amount) || person.amount < 0)) {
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
  checkShares(command.amount - resolved.reduce((sum, person) => sum + person.amount, 0), shares, active);
  let originalSplit: Expense['originalSplit'];
  if (rounding !== 'none') {
    const result = roundSplit({ ...command, shares, guests: resolved, rounding });
    originalSplit = { shares: command.shares, guests: guests.map(({ id, amount }) => ({ id, amount })) };
    shares = result.shares;
    resolved = result.guests;
  }
  // Keep a payment tick only while that one-off person's final amount is unchanged.
  return { rounding, originalSplit, shares, guests: resolved.map(person => ({ ...person,
    paidAt: previous.find(old => old.id === person.id && old.amount === person.amount)?.paidAt ?? null })) };
}

function normalizeAttachments(attachments: ExpenseAttachment[] | null | undefined): ExpenseAttachment[] | null {
  if (!attachments?.length) return null;
  if (attachments.length > MAX_ATTACHMENTS || new Set(attachments.map(item => item.id)).size !== attachments.length) {
    throw new Error('Check the attachments.');
  }
  return attachments;
}

function normalizePayers(command: Extract<Command, { type: 'addExpense' | 'reviseExpense' }>, group: Group): PayerPart[] | null {
  if (!command.payers?.length) return null;
  const active = activeMembers(group);
  const payers = command.payers;
  if (new Set(payers.map(part => part.memberId)).size !== payers.length ||
      payers.some(part => !active.some(member => member.id === part.memberId) ||
        !Number.isSafeInteger(part.amount) || part.amount <= 0) ||
      payers.reduce((sum, part) => sum + part.amount, 0) !== command.amount ||
      !payers.some(part => part.memberId === command.payerId)) {
    throw new Error('Check who paid and the paid amounts.');
  }
  return payers.length === 1 ? null : payers;
}

function normalizeItems(items: ReceiptItem[] | null | undefined, group: Group): ReceiptItem[] | null {
  if (!items?.length) return null;
  if (items.length > 60) throw new Error('Too many receipt items.');
  const active = activeMembers(group);
  const resolved = items.map(item => {
    const name = item.name.trim();
    if (!name || !Number.isSafeInteger(item.amount) || item.amount <= 0 ||
        (item.memberIds ?? []).some(id => !active.some(member => member.id === id))) {
      throw new Error('Check the receipt items.');
    }
    const memberIds = item.memberIds?.length ? [...new Set(item.memberIds)] : undefined;
    return { name, amount: item.amount, ...(memberIds ? { memberIds } : {}) };
  });
  return resolved;
}

function addToGroup(group: Group, command: Exclude<Extract<Command, { groupId: string }>, { type: 'deleteGroup' }>, id: string, linked?: string[]): Group {
  if (command.revision !== group.revision) throw new Error('This group changed. Review the new balances and try again.');
  const updated = { ...group, sample: false, revision: group.revision + 1 };
  if (command.type === 'setExpenseRounding' || command.type === 'updateGroup') {
    if (command.type === 'updateGroup') {
      if (!canEditGroup(group)) throw new Error('You don’t have permission to edit this group.');
      updated.name = command.name;
      updated.description = command.description;
      updated.photo = command.photo;
    }
    const mode = command.type === 'setExpenseRounding' ? command.mode : command.rounding;
    if (mode === undefined) return updated;
    if (group.ownerId !== group.viewerId) throw new Error('Only the group creator can change expense rounding.');
    return { ...updated, expenseRounding: {
      kind: 'expenseRounding', id, creatorId: group.viewerId, mode, createdAt: new Date().toISOString(),
    } };
  }
  if (command.type === 'setSettlementRoute') {
    if (group.ownerId !== group.viewerId || !group.members.some(m => m.id === group.ownerId)) {
      throw new Error('Only the group creator can change the settlement route.');
    }
    if ((group.settlement?.mode ?? 'direct') === command.mode) throw new Error('This route is already active.');
    return { ...updated, settlement: {
      kind: 'settlementRoute', id, creatorId: group.viewerId, mode: command.mode, createdAt: new Date().toISOString(),
    } };
  }
  if (command.type === 'setMemberAccess') {
    if (!isGroupAdmin(group)) throw new Error('Only the creator or an admin can change member permissions.');
    if (command.adminIds && (group.viewerId !== group.ownerId ||
        command.adminIds.some(id => !group.adminCandidates?.includes(id)))) {
      throw new Error('Only the creator can appoint joined members as admins.');
    }
    return { ...updated, membersCanAdd: command.membersCanAdd,
      membersCanEdit: command.membersCanEdit ?? group.membersCanEdit, adminIds: command.adminIds ?? group.adminIds };
  }
  if (command.type === 'addPeople' || command.type === 'addMember') {
    if (!canAddMembers(group)) throw new Error('Only the creator or an admin can add members.');
    if (command.type === 'addPeople') {
      if (!linked || group.members.length + command.peerIds.length > 50) throw new Error('Check the selected members.');
      const names = memberLabels(activeMembers(group).map(member => member.name), linked);
      return { ...updated, members: [...group.members, ...names.map((name, i) => ({ id: `${id}-${i}`, name }))] };
    }
    if (group.members.length >= 50) throw new Error('This group already has 50 people.');
    if (activeMembers(group).some(member => member.name.toLowerCase() === command.name.trim().toLowerCase())) {
      throw new Error('Use a name not already in the group.');
    }
    return { ...updated, members: [...group.members, { id, name: command.name }] };
  }
  if (command.type === 'removeMember') {
    if (group.ownerId !== group.viewerId) throw new Error('Only the group creator can remove members.');
    const member = group.members.find(candidate => candidate.id === command.memberId && !candidate.removedAt);
    if (!member) throw new Error('This member is no longer in the group.');
    if (member.id === group.ownerId) throw new Error('The group creator can’t be removed.');
    const net = group.entries.reduce((sum, entry) => sum + change(entry, member.id), 0);
    if (net !== 0) throw new Error('Settle this member’s balance before removing them.');
    return { ...updated, members: group.members.map(candidate => candidate.id === member.id
      ? { ...candidate, removedAt: new Date().toISOString() } : candidate),
      adminIds: group.adminIds?.filter(id => id !== member.id),
      adminCandidates: group.adminCandidates?.filter(id => id !== member.id),
      issuedInvites: group.issuedInvites?.filter(invite => invite.memberId !== member.id) };
  }
  if (command.type === 'reviseExpense' || command.type === 'voidExpense') {
    const current = group.entries.find((entry): entry is Expense => entry.id === command.id && entry.kind === 'expense');
    if (!current) throw new Error('This expense is no longer in the group.');
    if (current.voided) throw new Error('This expense was already voided.');
    if (command.type === 'reviseExpense' && !canEditExpense(current, group.viewerId)) {
      throw new Error('Only the person listed under Paid by can edit this expense.');
    }
    if (command.type === 'voidExpense' && current.creatorId !== group.viewerId) {
      throw new Error('Only the person who added this expense can void it.');
    }
    if (current.version !== command.version) throw new Error('This expense changed. Review the latest version before saving.');
    const at = new Date().toISOString();
    const version = current.version + 1;
    const history = expenseRevisions(current);
    const repayments = expenseRepayments(group, current.id);
    if (command.type === 'voidExpense') {
      if (repayments.length) throw new Error('Mark the recorded shares unpaid before voiding this expense.');
      const entry: Expense = { ...current, version, voided: { at, by: group.viewerId, reason: command.reason } };
      const revision: ExpenseRevision = { ...expenseValues(current), version, action: 'voided', actorId: group.viewerId, at, reason: command.reason };
      return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id
        ? { ...entry, history: appendRevision(history, revision) } : candidate) };
    }
    const { description, amount, category, payerId, method, date } = command;
    if (!activeMembers(group).some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const split = resolveSplit(command, group, current);
    const payers = normalizePayers(command, group);
    const items = normalizeItems(command.items ?? current.items ?? null, group);
    const entry: Expense = { ...current, version, description, amount, category, payerId, method, date,
      ...split, payers,
      ...(items ? { items } : { items: null }),
      attachments: normalizeAttachments(command.attachments ?? current.attachments ?? null) };
    const before = expensePositions(current, repayments);
    const after = expensePositions(entry, repayments);
    const adjustments = group.members
      .filter(member => before.has(member.id) || after.has(member.id) || member.id === current.creatorId)
      .map(member => ({ memberId: member.id, before: before.get(member.id) ?? 0, after: after.get(member.id) ?? 0 }));
    if (adjustments.some(part => part.before !== part.after && group.members.some(m => m.id === part.memberId && m.removedAt))) {
      throw new Error('This edit would change the balance of a member who left the group.');
    }
    const revision: ExpenseRevision = { ...expenseValues(entry), version, action: 'revised', actorId: group.viewerId, at,
      ...(repayments.length ? { paymentAdjustments: adjustments } : {}) };
    return { ...updated, entries: group.entries.map(candidate => candidate.id === current.id
      ? { ...entry, history: appendRevision(history, revision) } : candidate) };
  }
  if (command.type === 'voidPayment') {
    const current = group.entries.find((entry): entry is PaymentEntry => entry.id === command.id && entry.kind === 'payment');
    if (!current) throw new Error('This payment is no longer in the group.');
    if (current.forExpenseId) throw new Error('Mark this share unpaid from its expense instead.');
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
  if (command.type === 'setExpenseSharePaid') {
    const expense = group.entries.find((entry): entry is Expense => entry.kind === 'expense' && entry.id === command.id);
    if (!expense || expense.voided) throw new Error('This expense is no longer active.');
    if (expense.version !== command.version) throw new Error('This expense changed. Review the latest version before saving.');
    if (!canSetExpenseSharePaid(group.viewerId, command, command.paid)) {
      throw new Error(command.paid ? 'Only the person paying can mark this share paid.'
        : 'Only the person paying or receiving can mark this share unpaid.');
    }
    if (!hasActiveParties(group, command)) throw new Error('Both people must still be in the group.');
    const repayments = expenseRepayments(group, expense.id);
    if (command.paid) {
      const transfer = expenseTransfers(expense, repayments).find(part => sameParties(part, command));
      if (!transfer) throw new Error('Nothing is due for this share.');
      const entry: PaymentEntry = { ...base, kind: 'payment', from: transfer.from, to: transfer.to,
        amount: nextSharePaymentAmount(transfer.amount),
        date: localDate(), forExpenseId: expense.id };
      return { ...updated, entries: [entry, ...group.entries] };
    }
    const payment = repaymentToUndo(repayments, command);
    if (!payment) throw new Error('Choose which recorded payment to mark unpaid.');
    const entry: PaymentEntry = { ...payment, version: payment.version + 1,
      voided: { at: base.createdAt, by: group.viewerId, reason: 'Expense share marked unpaid' } };
    return { ...updated, entries: group.entries.map(candidate => candidate.id === payment.id ? entry : candidate) };
  }
  let entry: Entry;
  if (command.type === 'addExpense') {
    const { description, amount, category, payerId, method, date } = command;
    if (!activeMembers(group).some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const split = resolveSplit(command, group);
    const payers = normalizePayers(command, group);
    const items = normalizeItems(command.items, group);
    const values = { description, amount, category, payerId, method, date, ...split,
      ...(payers ? { payers } : {}), ...(items ? { items } : {}),
      attachments: normalizeAttachments(command.attachments) };
    entry = { ...base, kind: 'expense', ...values, voided: null,
      history: [{ ...values, version: 1, action: 'created', actorId: base.creatorId, at: base.createdAt }] };
  } else {
    const { from, to, amount } = command;
    const earlier = command.type === 'recordEarlierPayment';
    const window = earlier ? earlierPayments(group).find(option => option.before.id === command.beforeExpenseId) : null;
    if (earlier && (!window || command.date < window.after.date || command.date > window.latestDate)) {
      throw new Error('Check the payment date and the expenses it falls between.');
    }
    const limit = window
      ? window.payments.find(p => p.from === from && p.to === to)?.amount ?? 0
      : paymentLimit(group, from, to);
    if (![from, to].includes(group.viewerId) || !Number.isSafeInteger(amount) || amount <= 0 || amount > limit) {
      throw new Error('Check the payment direction and outstanding balances.');
    }
    entry = { ...base, kind: 'payment', from, to, amount,
      ...(earlier ? { beforeExpenseId: command.beforeExpenseId, date: command.date } : { date: localDate() }),
      ...(group.settlement?.mode === 'leader' && { settlementId: group.settlement.id }) };
  }
  return { ...updated, entries: [entry, ...group.entries] };
}

function personalValues(command: Extract<Command, { type: 'addPersonal' | 'revisePersonal' }>) {
  const { direction, person, amount, reason, category, tag, date, dueDate } = command;
  return { direction, person: person ?? null, amount, reason, category, tag: tag ?? null, date, dueDate: dueDate ?? null };
}

/** Apply a validated command to an authorized snapshot. Never mutate the caller's state. */
export function apply(ledger: Ledger, command: Command, operationId: string, linked?: string[]): Ledger {
  const { profile, groups, personal } = ledger;
  switch (command.type) {
    case 'createGroup': {
      const names = [profile, ...command.names];
      if ((command.peerIds && !linked) || names.length + (command.peerIds?.length ?? 0) > 50 ||
          new Set(names.map(name => name.toLowerCase())).size !== names.length) throw new Error('Check the group members.');
      const members = [...names, ...memberLabels(names, linked ?? [])].map((name, i) => ({ id: `${operationId}-${i}`, name }));
      const group: Group = {
        id: operationId, name: command.name, theme: command.theme, currency: command.currency ?? 'INR', sample: false,
        viewerId: members[0].id, ownerId: members[0].id, members, entries: [], revision: 0,
        membersCanAdd: command.membersCanAdd ?? false, membersCanEdit: command.membersCanEdit ?? false,
      };
      return { profile, groups: [group, ...groups], personal };
    }
    case 'deleteGroup': {
      const group = groups.find(g => g.id === command.groupId);
      if (!group || !isGroupAdmin(group)) throw new Error('Only the creator or an admin can delete this group.');
      if (group.revision !== command.revision) throw new Error('This group changed. Review it before deleting.');
      return { ...ledger, groups: groups.filter(g => g.id !== group.id) };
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
      return { profile, groups: groups.map(g => g.id === command.groupId ? addToGroup(g, command, operationId, linked) : g), personal };
  }
}
