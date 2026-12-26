import type { Group } from '../contracts/ledger';

export function canAddMembers(group: Group) {
  return group.viewerId === group.ownerId || group.membersCanAdd === true;
}

// Account identity is never a display name. Give two people called "Sam"
// distinct ledger labels instead of merging them or rejecting a valid invite.
export function memberLabels(existing: string[], names: string[]) {
  const taken = new Set(existing.map(name => name.toLowerCase()));
  return names.map(name => {
    let label = name;
    for (let i = 2; taken.has(label.toLowerCase()); i++) {
      const suffix = ` (${i})`;
      label = name.slice(0, 36 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix;
    }
    taken.add(label.toLowerCase());
    return label;
  });
}
