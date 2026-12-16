export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function dateLabel(value: string) {
  const date = new Date();
  if (value === localDate(date)) return 'Today';
  date.setDate(date.getDate() - 1);
  if (value === localDate(date)) return 'Yesterday';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
