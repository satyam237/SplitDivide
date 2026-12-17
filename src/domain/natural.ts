import { parseMoney } from './money';

export type NaturalDraft = {
  description: string;
  amount: number | null;
  payerName: string | null;
  participants: string[] | null;
  includesEveryone: boolean;
};

function cleanName(value: string) {
  return value.replace(/^[,;:]+|[,;:]+$/g, '').replace(/\s+(?:for|split|equally|and|with|between|among)\b.*$/i, '')
    .replace(/^and\s+/i, '').replace(/[.!?]+$/, '').trim().slice(0, 36);
}

/** Parse a sentence into an editable draft. It never saves or infers a missing amount. */
export function parseNaturalExpense(text: string): NaturalDraft {
  const input = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const moneyMatch = /(?:^|\s)(?:[₹$€£]|INR|USD|EUR|GBP|AED|Rs\.?)?\s*((?:\d{1,3}(?:,\d{2,3})*|\d+)(?:\.\d{1,2})?)(?=\s|$)/i.exec(input);
  const amount = moneyMatch ? parseMoney(moneyMatch[1].replaceAll(',', '')) : null;
  const paid = /\b([\p{L}][\p{L}\p{M}.'’-]*(?:\s+[\p{L}][\p{L}\p{M}.'’-]*)?)\s+paid\b/iu.exec(input);
  const payerName = paid ? cleanName(paid[1]) || null : null;
  const descriptionMatch = /\bfor\s+(.+?)(?=\s*(?:,|\bsplit\b|\bamong\b|\bbetween\b|\bwith\b|\bequally\b|$))/i.exec(input);
  const description = (descriptionMatch?.[1] ?? input.replace(/\b[\p{L}][\p{L}\p{M}.'’-]*\s+paid\b/iu, '')
    .replace(/(?:[₹$€£]|INR|USD|EUR|GBP|AED|Rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?/gi, '')
    .replace(/\bsplit\b.*$/i, '').replace(/^[\s,.-]+|[\s,.-]+$/g, '')).trim().slice(0, 90);
  const split = /\b(?:split\s+)?(?:with|between|among)\s+(.+)$/i.exec(input);
  const tail = split?.[1]?.trim() ?? '';
  const includesEveryone = /\b(?:everyone|everybody|all)\b/i.test(tail);
  const participants = split
    ? tail.split(/\s*,\s*|\s+and\s+|\s*&\s*/i).map(cleanName).filter(Boolean)
    : null;
  return { description, amount, payerName, participants: participants?.length ? participants : null, includesEveryone };
}
