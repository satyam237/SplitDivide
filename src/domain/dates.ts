export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function advanceRecurring(dateValue: string, interval: 'weekly' | 'monthly', anchor: number) {
  // Calendar days, independent of local DST transitions. Preserve the intended
  // day across short months, so January 31 becomes February 28 then March 31.
  const date = new Date(dateValue + 'T12:00:00Z');
  if (interval === 'weekly') date.setUTCDate(date.getUTCDate() + 7);
  else {
    date.setUTCMonth(date.getUTCMonth() + 2, 0);
    date.setUTCDate(Math.min(anchor, date.getUTCDate()));
  }
  return date.toISOString().slice(0, 10);
}

export function dateLabel(value: string) {
  const date = new Date();
  if (value === localDate(date)) return 'Today';
  date.setDate(date.getDate() - 1);
  if (value === localDate(date)) return 'Yesterday';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
