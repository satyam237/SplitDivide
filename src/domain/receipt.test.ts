import { expect, it } from 'vitest';
import { parseReceipt } from './receipt';
import { upiLink } from './upi';

it('prefers the final total over subtotal, GST, cash, and change in Indian formats', () => {
  expect(parseReceipt('Cafe North\nSubtotal 12,000.00\nGST 200.45\nGRAND TOTAL ₹12,200.45\nCash 13,000\nChange 799.55'))
    .toMatchObject({ description: 'Cafe North', amount: 1220045 });
  expect(parseReceipt('Shop\nTOTAL\nRs. 1,23,456.50').amount).toBe(12345650);
  expect(parseReceipt('GST 21.23\nSubtotal 500.00\nOrder 12345').amount).toBeNull();
  expect(parseReceipt('Total -500.00').amount).toBeNull();
  expect(parseReceipt('Total 15.989').amount).toBeNull();
});

it('builds a UPI request for the exact review amount and never accepts injected parameters', () => {
  expect(upiLink('rahul-2@bank', 'Rahul & Co', 1050)).toBe('upi://pay?pa=rahul-2%40bank&pn=Rahul%20%26%20Co&am=10.50&cu=INR');
  expect(upiLink('rahul@bank&am=500', 'Rahul', 50)).toBeNull();
  expect(upiLink('rahul@bank', 'Rahul', -10)).toBeNull();
});
