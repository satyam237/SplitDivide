import { useEffect, useState } from 'react';
import { FileText, Image as ImageIcon, Paperclip } from 'lucide-react';
import { MAX_ATTACHMENTS, attachmentLabel, formatBytes, type AttachmentMeta } from '../../contracts/attachments';

export function AttachmentPicker({ attachments, onChange, upload, groupId, canAttach, onBusyChange }: {
  attachments: AttachmentMeta[]; onChange: (next: AttachmentMeta[]) => void;
  upload: (groupId: string, file: File) => Promise<AttachmentMeta>; groupId: string; canAttach: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!canAttach) return <p className="hint">Receipt attachments aren’t enabled on this server yet.</p>;

  async function add(files: File[]) {
    if (!files.length) return;
    setError('');
    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) { setError(`You can attach up to ${MAX_ATTACHMENTS} receipts per expense.`); return; }
    if (files.length > room) setError(`You can attach up to ${MAX_ATTACHMENTS} receipts per expense.`);
    const chosen = files.slice(0, room);
    setBusy(true);
    onBusyChange?.(true);
    const next = [...attachments];
    try {
      for (const file of chosen) {
        try { next.push(await upload(groupId, file)); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Couldn’t upload the file.'); break; }
      }
      onChange(next);
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return <fieldset className="attachments-pick"><legend>Receipt or bill <span className="subtle">(optional)</span></legend>
    <p className="hint">Photo, scan or PDF, up to {MAX_ATTACHMENTS} files of 5 MB each. Everyone in this group can view them.</p>
    {attachments.length > 0 && <ul className="attachment-list">{attachments.map(item =>
      <li className="line" key={item.id}>
        {item.type === 'application/pdf' ? <FileText aria-hidden size={19}/> : <ImageIcon aria-hidden size={19}/>}
        <span className="row-content"><strong>{item.name}</strong>
          <small>{attachmentLabel(item.type)} · {formatBytes(item.size)}</small></span>
        <button type="button" className="text-action" disabled={busy}
          aria-label={`Remove ${item.name}`} onClick={() => onChange(attachments.filter(other => other.id !== item.id))}>Remove</button>
      </li>)}</ul>}
    {attachments.length < MAX_ATTACHMENTS && <label className="secondary file-pick">
      <Paperclip aria-hidden size={18}/>{busy ? 'Uploading…' : 'Add photo or PDF'}
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" multiple disabled={busy}
        aria-label="Add photo or PDF" onChange={async event => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          event.target.value = '';
          await add(files);
        }}/>
    </label>}
    {error && <p role="alert" className="error">{error}</p>}
  </fieldset>;
}

export function AttachmentList({ attachments, read }: {
  attachments: AttachmentMeta[]; read?: (id: string) => Promise<Blob>;
}) {
  const [preview, setPreview] = useState<{ id: string; url: string; name: string; type: AttachmentMeta['type'] } | null>(null);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  async function toggle(item: AttachmentMeta) {
    if (!read) return;
    if (preview?.id === item.id) { setPreview(null); return; }
    setBusyId(item.id);
    setError('');
    try {
      const blob = await read(item.id);
      setPreview({ id: item.id, url: URL.createObjectURL(blob), name: item.name, type: item.type });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t open this receipt.');
    } finally { setBusyId(''); }
  }

  if (!attachments.length) return null;
  return <section className="attachments" aria-label="Receipts">
    <h4><Paperclip aria-hidden size={16}/> Receipts</h4>
    <ul>{attachments.map(item => <li className="line" key={item.id}>
      {item.type === 'application/pdf' ? <FileText aria-hidden size={19}/> : <ImageIcon aria-hidden size={19}/>}
      <span className="row-content"><strong>{item.name}</strong>
        <small>{attachmentLabel(item.type)} · {formatBytes(item.size)}</small></span>
      {read && <button type="button" className="secondary" disabled={busyId === item.id}
        aria-label={`${preview?.id === item.id ? 'Hide' : 'View'} ${item.name}`}
        onClick={() => void toggle(item)}>{busyId === item.id ? 'Opening…' : preview?.id === item.id ? 'Hide' : 'View'}</button>}
    </li>)}</ul>
    {error && <p role="alert" className="error">{error}</p>}
    {preview && <div className="attachment-preview">
      {preview.type === 'application/pdf'
        ? <iframe title={preview.name} src={preview.url}/>
        // Receipts are local/blob URLs, so Next's remote image optimizer does not apply.
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={preview.url} alt={preview.name}/>}
      <div className="row-actions">
        <a className="secondary" href={preview.url} target="_blank" rel="noreferrer">Open in new tab</a>
        <a className="secondary" href={preview.url} download={preview.name}>Download</a>
      </div>
    </div>}
  </section>;
}
