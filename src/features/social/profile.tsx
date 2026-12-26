'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Save } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import {
  descriptionLimit, privateVisibility, validEmail, validPhone, validUsername, visibleUsername,
  type AccountProfile, type PublicProfile,
} from '../../contracts/social';
import { useSocialState } from '../../client/use-social';
import { Avatar } from '../../ui/elements';
import { Form } from '../../ui/form';

export function ProfileIdentity({ name, profile, heading = false }: {
  name: string; profile: PublicProfile | AccountProfile; heading?: boolean;
}) {
  const username = visibleUsername(profile);
  return <div className="profile-identity">
    <Avatar name={name}/>
    <div>
      {heading ? <h1 className="profile-name">{name}</h1> : <strong>{name}</strong>}
      {username && <p className="profile-handle">@{username}</p>}
      {profile.description && <p className="profile-bio">{profile.description}</p>}
    </div>
  </div>;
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
      <p>Choose a username and add a short description for friends.</p>
      <button className="primary" onClick={onEdit}>Set up account</button>
    </section>}
    {state && <section>
      <h2>Public profile preview</h2>
      <ProfileIdentity name={profile} profile={state.account}/>
      <p className="hint">{client ? 'Friends and people in your groups can see this profile.'
        : 'This profile is a local preview. Your details stay in this browser.'}</p>
    </section>}
  </>;
}

function AccountForm({ profile, save, onDone, initial, updateAccount }: {
  profile: string;
  save: Save;
  onDone: () => void;
  updateAccount: ReturnType<typeof useSocialState>['updateAccount'];
  initial: AccountProfile;
}) {
  const [name, setName] = useState(profile);
  const [username, setUsername] = useState(initial.username);
  const [description, setDescription] = useState(initial.description ?? '');
  const [shareUsername, setShareUsername] = useState(!initial.setupComplete || initial.visibility.username === 'public');
  const [email, setEmail] = useState(initial.email);
  const [phone, setPhone] = useState(initial.phone);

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
      username: nextUsername, description: description.trim(), email: nextEmail, phone: nextPhone,
      visibility: { ...privateVisibility(), name: 'public', username: shareUsername ? 'public' : 'private' }, setupComplete: true,
    });
    onDone();
  }}>
    <label>Display name
      <input required maxLength={36} autoComplete="name" aria-label="Display name" value={name} onChange={event => setName(event.target.value)}/>
    </label>
    <label>Username
      <input maxLength={30} autoCapitalize="none" spellCheck={false} placeholder="rahul_s" aria-label="Username"
        value={username} onChange={event => setUsername(event.target.value)}/>
      <small>3–30 letters, numbers, dots or underscores.</small>
    </label>
    <label className="checkbox-row"><input type="checkbox" role="switch" aria-label="Username visible to others"
      checked={shareUsername} onChange={event => setShareUsername(event.target.checked)}/>Show username on my profile</label>
    <label>Description (optional)
      <input maxLength={descriptionLimit} placeholder="A little about you" value={description}
        aria-label="Description (optional)" onChange={event => setDescription(event.target.value)}/>
      <small>Friends and group members can see your name and description. {description.length}/{descriptionLimit}</small>
    </label>
    <fieldset>
      <legend>Private contact details</legend>
      <p className="hint">Optional. These won’t appear on your profile.</p>
      <div className="field-pair mt-3">
        <label>Email address
          <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
            maxLength={254} placeholder="you@example.test" aria-label="Email address" value={email} onChange={event => setEmail(event.target.value)}/>
        </label>
        <label>Phone number
          <input type="tel" inputMode="tel" autoComplete="tel" maxLength={24} placeholder="+91 90000 00000" aria-label="Phone number"
            value={phone} onChange={event => setPhone(event.target.value)}/>
        </label>
      </div>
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
  return <AccountForm profile={profile} save={save} onDone={onDone} updateAccount={updateAccount} initial={state.account}/>;
}
