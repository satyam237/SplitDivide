/** A handoff is never proof of payment. Only the user can confirm settlement. */
export function upiLink(address: string, name: string, paise: number) {
  const vpa = address.trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,127}@[a-z0-9][a-z0-9.-]{1,63}$/i.test(vpa) ||
      !Number.isSafeInteger(paise) || paise < 1 || !name.trim()) return null;
  return 'upi://pay?pa=' + encodeURIComponent(vpa) + '&pn=' + encodeURIComponent(name.trim().toWellFormed()) +
    '&am=' + Math.floor(paise / 100) + '.' + String(paise % 100).padStart(2, '0') + '&cu=INR';
}
