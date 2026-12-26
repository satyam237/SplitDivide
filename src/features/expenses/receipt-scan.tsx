'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import type { ReceiptItem, Share } from '../../contracts/ledger';
import { parseReceipt } from '../../domain/receipt';
import { money, parseMoney, splitEqual } from '../../domain/money';

type ScanResult = ReturnType<typeof parseReceipt>;
type Member = { id: string; name: string };
type DraftItem = { name: string; amount: string; assign: string };

export function ReceiptScan({ members, includedIds, currency, onScanned, onItemsChange, onApplyShares, disabled = false }: {
  members: Member[];
  includedIds: string[];
  currency: string;
  onScanned: (result: ScanResult) => void;
  onItemsChange?: (items: ReceiptItem[]) => void;
  onApplyShares?: (shares: Share[]) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const state = useRef<{ run: number; worker?: { terminate: () => Promise<unknown> } }>({ run: 0 });

  useEffect(() => () => {
    // Invalidate an in-flight OCR job and release its worker when the sheet closes.
    state.current.run += 1;
    void state.current.worker?.terminate().catch(() => {});
  }, []);

  async function scan(file: File) {
    const run = ++state.current.run;
    setBusy(true);
    setProgress(0);
    setMessage('');
    setError('');
    setItems([]);
    const current = state.current;
    current.worker = undefined;
    let worker: { recognize: (image: File) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> } | undefined;
    try {
      const { createWorker } = await import('tesseract.js');
      if (run !== state.current.run) return;
      worker = await createWorker('eng', 1, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr',
        gzip: true,
        workerBlobURL: false,
        logger: event => {
          if (run === state.current.run) setProgress(Math.round(event.progress * 100));
        },
      });
      current.worker = worker;
      if (run !== state.current.run) return;
      const { data } = await worker.recognize(file);
      if (run !== state.current.run) return;
      const parsed = parseReceipt(data.text);
      if (parsed.amount === null && !parsed.description && !parsed.items.length) {
        setMessage('Couldn’t find a labelled total, description or item lines. Enter them manually.');
        return;
      }
      setItems(parsed.items.map(item => ({ name: item.name, amount: String(item.amount / 100), assign: 'shared' })));
      onScanned(parsed);
      onItemsChange?.(parsed.items);
      setMessage(parsed.amount === null
        ? 'Filled the description and found item lines. Check them and enter the total you can see.'
        : `Filled the amount ${money(parsed.amount, currency)}, description and item lines. Check them before saving.`);
    } catch {
      if (run === state.current.run) setError('Couldn’t read this image. Try a clearer photo or enter it manually.');
    } finally {
      if (worker) await worker.terminate().catch(() => {});
      if (run === state.current.run) {
        state.current.worker = undefined;
        setBusy(false);
      }
    }
  }

  function applyItems() {
    if (!onApplyShares || !includedIds.length) {
      setError('Choose at least one person in the split before applying items.');
      return;
    }
    const totals = new Map<string, number>();
    let total = 0;
    try {
      for (const item of items) {
        const value = parseMoney(item.amount);
        if (!value) throw new Error(`Check the amount for “${item.name || 'item'}”.`);
        total += value;
        if (item.assign === 'shared') {
          for (const part of splitEqual(value, includedIds)) {
            totals.set(part.memberId, (totals.get(part.memberId) ?? 0) + part.amount);
          }
        } else if (includedIds.includes(item.assign)) {
          totals.set(item.assign, (totals.get(item.assign) ?? 0) + value);
        } else {
          throw new Error('Only people in the split can receive an item.');
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the item amounts.');
      return;
    }
    if (!total) { setError('Add at least one item amount before applying.'); return; }
    onApplyShares([...totals].filter(([, value]) => value > 0).map(([memberId, amount]) => ({ memberId, amount })));
    onItemsChange?.(items.map(item => ({
      name: item.name.trim().slice(0, 80), amount: parseMoney(item.amount) ?? 0,
      memberIds: item.assign === 'shared' ? [...includedIds] : [item.assign],
    })));
    setError('');
    setMessage(`Applied item amounts totalling ${money(total, currency)} to exact shares. Any tax or rounding goes to the payer’s share.`);
  }

  return <details className="scan-receipt">
    <summary><ScanLine size={18} aria-hidden="true"/> Scan a receipt</summary>
    <label>Receipt photo
      <input type="file" accept="image/*" disabled={disabled || busy} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void scan(file);
      }}/>
    </label>
    {busy && <p role="status">Reading receipt on this device… {progress}%</p>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {!!items.length && <div className="receipt-items">
      <p className="hint">Assign each scanned item to one person or share it equally. Edit anything the scan misread.</p>
      {items.map((item, index) => <div className="receipt-item" key={index}>
        <label>Item<input aria-label={`Item ${index + 1} name`} value={item.name} onChange={event =>
          setItems(items.map((entry, i) => i === index ? { ...entry, name: event.target.value } : entry))}/></label>
        <label>Amount<input aria-label={`Item ${index + 1} amount`} inputMode="decimal" value={item.amount}
          onChange={event => setItems(items.map((entry, i) => i === index ? { ...entry, amount: event.target.value } : entry))}/></label>
        <label>For<select aria-label={`Assign ${item.name || `item ${index + 1}`}`} value={item.assign}
          onChange={event => setItems(items.map((entry, i) => i === index ? { ...entry, assign: event.target.value } : entry))}>
          <option value="shared">Shared equally</option>
          {members.filter(member => includedIds.includes(member.id)).map(member =>
            <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
        <button type="button" className="text-action" onClick={() => setItems(items.filter((_, i) => i !== index))}>Remove</button>
      </div>)}
      <button type="button" className="secondary" onClick={applyItems}>Apply item split</button>
    </div>}
    <p className="hint">The image is read on this device and isn’t uploaded or stored. Check the filled amount, description and items before saving.</p>
  </details>;
}
