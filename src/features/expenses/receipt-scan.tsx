'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { parseReceipt } from '../../domain/receipt';
import { money } from '../../domain/money';

type ScanResult = ReturnType<typeof parseReceipt>;

export function ReceiptScan({ onScanned, disabled = false }: {
  onScanned: (result: ScanResult) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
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
      if (parsed.amount === null && !parsed.description) {
        setMessage('Couldn’t find a labelled total or description. Enter them manually.');
        return;
      }
      onScanned(parsed);
      setMessage(parsed.amount === null
        ? 'Filled the description. Check it and enter the total you can see.'
        : `Filled the amount ${money(parsed.amount)} and description. Check them before saving.`);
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
    <p className="hint">The image is read on this device and isn’t uploaded or stored. Check the filled amount and description before saving.</p>
  </details>;
}
