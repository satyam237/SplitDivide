import { parseMoney } from './money';

const currency = '(?:[₹$€£]|INR|USD|EUR|GBP|AED|Rs\\.?)?';
const amountToken = new RegExp('^' + currency + '\\s*((?:\\d+|\\d{1,3}(?:,\\d{2,3})*,\\d{3})(?:\\.\\d{1,2})?)(?:\\s*(?:INR|USD|EUR|GBP|AED|\\/-))?$', 'i');
const priceAtEnd = new RegExp('^(.+?)\\s+' + currency + '\\s*((?:\\d+|\\d{1,3}(?:,\\d{2,3})*,\\d{3})(?:\\.\\d{1,2})?)(?:\\s*(?:INR|USD|EUR|GBP|AED|\\/-))?$', 'i');

function moneyToken(value: string) {
  const match = amountToken.exec(value.trim());
  return match ? parseMoney(match[1].replaceAll(',', '')) : null;
}

/** Suggest totals only when labelled. Never guess from a tax, card, or order number. */
export function parseReceipt(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const label = /^(grand\s*total|amount\s*(?:payable|due)|net\s*(?:amount|total|payable)|total(?:\s*(?:amount|due|payable|incl\.? tax))?|balance\s*due)\b/i;
  const description = lines.slice(0, 4).find(line =>
    /[a-z]{3}/i.test(line) && !label.test(line) &&
    !/invoice|GSTIN|receipt|subtotal|^bill\b|^date\b|^tax\b|@|[0-9]{5}/i.test(line));
  let amount: number | null = null;
  let priority = 0;
  const items: { name: string; amount: number }[] = [];
  const skipItem = /invoice|gstin|receipt|subtotal|sub-total|^bill\b|^date\b|^time\b|^table\b|^order\b|^phone\b|^cash\b|^change\b|^card\b|^upi\b|^tax\b|^gst\b|^vat\b|^total\b|^grand\b|^amount\b|^net\b|^balance\b|^discount\b|^tip\b|^round|^qty\b|^item\b|www\.|https?:|@|\bGSTIN\b/i;
  for (const [i, line] of lines.entries()) {
    const match = label.exec(line);
    if (match) {
      const remainder = line.slice(match[0].length).replace(/^[\s:=]+/, '');
      const value = remainder || lines[i + 1] || '';
      const result = moneyToken(value);
      const score = /^total$/i.test(match[0]) ? 1 : 2;
      if (result && score >= priority) { amount = result; priority = score; }
      continue;
    }
    if (skipItem.test(line)) continue;
    const item = priceAtEnd.exec(line);
    if (!item || items.length >= 60) continue;
    const name = item[1].replace(/^\d+\s*[x×*]\s*/i, '').replace(/[\s:.-]+$/, '').trim().slice(0, 80);
    const value = parseMoney(item[2].replaceAll(',', ''));
    if (name.length < 2 || !/[a-z]/i.test(name) || !value) continue;
    items.push({ name, amount: value });
  }
  return { amount, description: description?.slice(0, 90) ?? '', items };
}
