import { useRef, useState } from 'react';
import { Camera, Settings2, Trash2 } from 'lucide-react';
import { MAX_GROUP_PHOTO_LENGTH, type Group, type Save } from '../../contracts/ledger';
import { canEditGroup, isGroupAdmin } from '../../domain/membership';
import { GroupArt } from '../../ui/elements';
import { Form } from '../../ui/form';

// Keep the ledger thumbnail small and discard image metadata before sending it.
async function thumbnail(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5_000_000) {
    throw new Error('Choose a JPG, PNG or WebP image up to 5 MB.');
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const context = canvas.getContext('2d');
    if (context) {
      const size = Math.min(image.width, image.height);
      context.fillStyle = 'white';
      context.fillRect(0, 0, 160, 160);
      context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 160, 160);
      for (const quality of [0.85, 0.65, 0.45]) {
        const photo = canvas.toDataURL('image/jpeg', quality);
        if (photo.length <= MAX_GROUP_PHOTO_LENGTH) return photo;
      }
    }
    throw new Error('Couldn’t resize this photo. Try a different image.');
  } finally {
    image.close();
  }
}

type SettingsProps = { group: Group; save: Save };

export function GroupSettings({ group, save, permissions, remove }: SettingsProps & {
  permissions?: () => void; remove: () => void;
}) {
  const initial = group.expenseRounding?.mode ?? 'none';
  const [enabled, setEnabled] = useState(initial !== 'none');
  const [direction, setDirection] = useState<'up' | 'down'>(initial === 'up' ? 'up' : 'down');
  const mode = enabled ? direction : 'none';
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const [photo, setPhoto] = useState(group.photo ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  if (!canEditGroup(group)) return <p className="sheet-body">You can no longer edit this group.</p>;

  async function select(file: File) {
    setLoading(true);
    setError('');
    try { setPhoto(await thumbnail(file)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Couldn’t load this photo.'); }
    finally { setLoading(false); }
  }

  const changed = name.trim() !== group.name || description.trim() !== (group.description ?? '') || photo !== (group.photo ?? null);
  const target = { groupId: group.id, revision: group.revision };
  return <Form label="Save settings" disabled={loading || !name.trim() || (!changed && mode === initial)}
    submit={() => changed ? save({ type: 'updateGroup', ...target, name, description, photo,
      rounding: mode !== initial ? mode : undefined }) : save({ type: 'setExpenseRounding', ...target, mode })}>
    <div className="people-actions">
      <GroupArt theme={group.theme} photo={photo}/>
      <button type="button" className="secondary" disabled={loading} onClick={() => picker.current?.click()}>
        <Camera/>{loading ? 'Preparing…' : photo ? 'Change photo' : 'Add photo'}
      </button>
      {photo && <button type="button" className="text-action" disabled={loading} onClick={() => setPhoto(null)}>Remove photo</button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <label>Group name<input required maxLength={60} value={name} onChange={e => setName(e.target.value)}/></label>
    <label>Description<textarea rows={3} maxLength={300} value={description} placeholder="What’s this group for?"
      onChange={e => setDescription(e.target.value)}/></label>
    <input ref={picker} type="file" hidden aria-label="Group photo" accept="image/jpeg,image/png,image/webp"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void select(file);
      }}/>
    {group.ownerId === group.viewerId && <>
      <fieldset>
        <legend>Expense rounding</legend>
        <label className="checkbox-row"><input type="checkbox" role="switch" checked={enabled}
          onChange={event => setEnabled(event.target.checked)}/>Round new expenses</label>
        {enabled && <div className="segments">
          <button type="button" aria-pressed={direction === 'up'} onClick={() => setDirection('up')}>Round up</button>
          <button type="button" aria-pressed={direction === 'down'} onClick={() => setDirection('down')}>Round down</button>
        </div>}
        <p className="hint">{enabled
          ? 'Round each person’s share independently to whole units. The bill stays unchanged; any difference is a separate adjustment to the first payer’s balance.'
          : 'Keep shares exact to two decimal places.'}</p>
      </fieldset>
      <p className="hint">This sets the default for everyone in the group. You can change it on each expense. Existing expenses won’t change.</p>
    </>}
    {isGroupAdmin(group) && <>
      {permissions && <button className="secondary" type="button" onClick={permissions}><Settings2/>Group permissions</button>}
      <button className="secondary danger" type="button" onClick={remove}><Trash2/>Delete group</button>
    </>}
  </Form>;
}

export function DeleteGroup({ group, save, cancel }: SettingsProps & { cancel: () => void }) {
  const [confirmed, setConfirmed] = useState(false);
  if (!isGroupAdmin(group)) return <p className="sheet-body">Only the creator and admins can delete this group.</p>;
  return <Form destructive label="Delete group" disabled={!confirmed} submit={() => save({
    type: 'deleteGroup', groupId: group.id, revision: group.revision,
  })}>
    <p>Delete <strong>{group.name}</strong> for everyone?</p>
    <p>This removes all expenses, balances, payments, receipts and recurring rules. Invitation links will stop working.</p>
    <label className="checkbox-row">
      <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>
      I understand this can’t be undone.
    </label>
    <button className="secondary" type="button" onClick={cancel}>Cancel</button>
  </Form>;
}
