import { parseMoney } from './money';

/** Suggest totals only when labelled. Never guess from a tax, card, or order number. */
export function parseReceipt(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const label = /^(grand\s*total|amount\s*(?:payable|due)|net\s*(?:amount|total|payable)|total(?:\s*(?:amount|due|payable|incl\.? tax))?|balance\s*due)\b/i;
  const description = lines.slice(0, 4).find(line =>
    /[a-z]{3}/i.test(line) && !label.test(line) &&
    !/invoice|GSTIN|receipt|subtotal|^bill\b|^date\b|^tax\b|@|[0-9]{5}/i.test(line));
  let amount: number | null = null;
  let priority = 0;
  for (const [i, line] of lines.entries()) {
    const match = label.exec(line);
    if (!match) continue;
    const remainder = line.slice(match[0].length).replace(/^[\s:=]+/, '');
    const value = remainder || lines[i + 1] || '';
    const money = /^(?:₹|INR|Rs\.?)?\s*((?:\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(?:\.\d{1,2})?)(?:\s*(?:INR|\/-))?$/i.exec(value);
    if (!money) continue;
    const result = parseMoney(money[1].replaceAll(',', ''));
    const score = /^total$/i.test(match[0]) ? 1 : 2;
    if (result && score >= priority) { amount = result; priority = score; }
  }
  return { amount, description: description?.slice(0, 90) ?? '' };
}
