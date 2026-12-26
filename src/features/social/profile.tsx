'use client';

import { useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import type { Save } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import {
  profileFields, toPublicProfile, validEmail, validPhone, validUsername,
  type ProfileField, type ProfileVisibility, type PublicProfile,
} from '../../contracts/social';
import { useSocialState } from '../../client/use-social';
import { profileRows } from '../../domain/social';
import { Avatar } from '../../ui/elements';
import { Form } from '../../ui/form';

const fieldCopy: Record<ProfileField, { label: string; hint: string; placeholder: string }> = {
  name: { label: 'Name', hint: 'Your display name in groups', placeholder: 'Your name' },
  username: { label: 'Username', hint: 'A short handle friends can recognize', placeholder: 'rahul_s' },
  email: { label: 'Email address', hint: 'Kept private unless you turn it on', placeholder: 'you@example.test' },
  phone: { label: 'Phone number', hint: 'Kept private unless you turn it on', placeholder: '+91 90000 00000' },
};

function ProfileValue({ field, value }: { field: ProfileField; value: string }) {
  if (field === 'email' && validEmail(value)) return <a className="profile-link" href={`mailto:${value}`}>{value}</a>;
  if (field === 'phone' && validPhone(value)) return <a className="profile-link" href={`tel:${value.replace(/[^\d+]/g, '')}`}>{value}</a>;
  if (field === 'username') return <span>@{value}</span>;
  return <span>{value}</span>;
}

/** Renders only fields the profile owner marked public. */
export function ProfileDetails({ name, profile, label }: { name: string; profile: PublicProfile; label: string }) {
  return <dl className="panel profile-rows" aria-label={label}>
    {profileRows(name, profile).map(row => <div className="profile-row" key={row.field}>
      <dt>{row.label}</dt>
      <dd>
        {row.visible ? <ProfileValue field={row.field} value={row.value}/>
          : row.provided ? <span className="private-badge"><Lock size={13} aria-hidden="true"/> Private</span>
            : <span className="subtle">Not set</span>}
      </dd>
    </div>)}
  </dl>;
}

export function YouAccount({ profile, onEdit, client }: { profile: string; onEdit: () => void; client?: SocialClient }) {
  const { state, error, refresh } = useSocialState(client);
  return <>
    <div className="panel">
      <button className="row" onClick={onEdit}>
        <Avatar name={profile}/>
        <span className="row-content"><strong>{profile}</strong><small>Change display name, contact details &amp; privacy</small></span>
        <ChevronRight aria-hidden="true"/>
      </button>
    </div>
    {!state && !error && <p className="hint" role="status">Loading account details…</p>}
    {error && <div className="hint" role="alert">Couldn’t refresh account details.
      <button className="text-action" onClick={() => void refresh()}>Try again</button></div>}
    {state && !state.account.setupComplete && <section className="panel account-callout">
      <h2>Finish account setup</h2>
      <p>Add your username and contact details, then choose what friends can see on your public profile.</p>
      <button className="primary" onClick={onEdit}>Set up account</button>
    </section>}
    {state && <>
      <h2>Public profile preview</h2>
      <p className="hint">{client
        ? 'Only people in your groups can see this profile. Your display name always appears in group records.'
        : 'This profile is a local preview. Your details stay in this browser.'}</p>
      <ProfileDetails name={profile} profile={toPublicProfile(state.account)} label="Public profile preview"/>
    </>}
  </>;
}

function AccountForm({ profile, save, onDone, initial, updateAccount }: {
  profile: string;
  save: Save;
  onDone: () => void;
  updateAccount: ReturnType<typeof useSocialState>['updateAccount'];
  initial: { username: string; email: string; phone: string; visibility: ProfileVisibility };
}) {
  const [name, setName] = useState(profile);
  const [username, setUsername] = useState(initial.username);
  const [email, setEmail] = useState(initial.email);
  const [phone, setPhone] = useState(initial.phone);
  const [visibility, setVisibility] = useState<ProfileVisibility>(initial.visibility);

  return <Form label="Save account" submit={async () => {
    const nextName = name.trim();
    const nextUsername = username.trim();
    const nextEmail = email.trim();
    const nextPhone = phone.trim();
    if (!nextName) throw new Error('Add a display name.');
    if (nextName.length > 36) throw new Error('Use a display name of 36 characters or fewer.');
    if (!validUsername(nextUsername)) throw new Error('Use 3–30 letters, numbers, dots or underscores for your username.');
    if (!validEmail(nextEmail)) throw new Error('Enter a valid email address, or leave it blank.');
    if (!validPhone(nextPhone)) throw new Error('Use 7–15 digits for your phone number, with an optional + prefix.');
    if (nextName !== profile) await save({ type: 'rename', name: nextName });
    await updateAccount({
      username: nextUsername, email: nextEmail, phone: nextPhone,
      visibility, setupComplete: true,
    });
    onDone();
  }}>
    <p className="hint">Choose what appears on your profile. Group records always show your display name, even when it’s private on your profile.</p>
    <label>Display name
      <input required maxLength={36} autoComplete="name" aria-label="Display name" value={name} onChange={event => setName(event.target.value)}/>
    </label>
    <div className="field-pair">
      <label>Username
        <input maxLength={30} autoCapitalize="none" spellCheck={false} placeholder="rahul_s" aria-label="Username"
          value={username} onChange={event => setUsername(event.target.value)}/>
        <small>3–30 letters, numbers, dots or underscores.</small>
      </label>
      <label>Phone number
        <input type="tel" inputMode="tel" autoComplete="tel" maxLength={24} placeholder="+91 90000 00000" aria-label="Phone number"
          value={phone} onChange={event => setPhone(event.target.value)}/>
      </label>
    </div>
    <label>Email address
      <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
        maxLength={254} placeholder="you@example.test" aria-label="Email address" value={email} onChange={event => setEmail(event.target.value)}/>
    </label>
    <fieldset className="visibility-list">
      <legend>Visible to friends</legend>
      <p className="hint">People can find you in the directory by your public name or username. Only turn on details you want to share.</p>
      {profileFields.map(field => <label className="visibility-item" key={field}>
        <span className="row-content">
          <strong>{fieldCopy[field].label}</strong>
          <small>{fieldCopy[field].hint}</small>
        </span>
        <span className="visibility-control">
          <input type="checkbox" role="switch" aria-label={`${fieldCopy[field].label} visible to others`}
            checked={visibility[field] === 'public'}
            onChange={event => setVisibility({
              ...visibility,
              [field]: event.target.checked ? 'public' : 'private',
            })}/>
          <span aria-hidden="true">{visibility[field] === 'public' ? 'Public' : 'Private'}</span>
        </span>
      </label>)}
    </fieldset>
  </Form>;
}

export function AccountSettings({ profile, save, onDone, client }: {
  profile: string; save: Save; onDone: () => void; client?: SocialClient;
}) {
  const { state, error, updateAccount } = useSocialState(client);
  if (!state) return <div className="sheet-body">
    <p className="subtle" role={error ? 'alert' : 'status'}>{error
      ? 'Couldn’t load account details. Close and try again.'
      : 'Loading account details…'}</p>
  </div>;
  return <AccountForm profile={profile} save={save} onDone={onDone} updateAccount={updateAccount} initial={{
    username: state.account.username,
    email: state.account.email,
    phone: state.account.phone,
    visibility: state.account.visibility,
  }}/>;
}
