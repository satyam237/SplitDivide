import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validEmail, validPhone, validUsername } from '../contracts/social';
import {
  friendProfile, readSocial, selfPublicProfile, socialSource, socialStorageKey, updateAccountProfile,
} from './social';

let storage: Map<string, string>;

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('account profile and visibility', () => {
  it('uses only the authenticated client for shared profiles, including during failures', async () => {
    const local = await updateAccountProfile({
      username: 'preview', phone: '', email: 'local@example.test',
      visibility: { name: 'public', username: 'public', email: 'private', phone: 'private' },
    });
    const account = { ...local.account, username: 'signed.in', email: 'private@example.test' };
    const directory = { selfId: crypto.randomUUID(), account, peers: [] };
    const client = {
      directory: vi.fn().mockResolvedValueOnce(directory).mockRejectedValueOnce(new Error('offline')),
      profile: vi.fn().mockResolvedValue(directory),
    };
    const read = vi.spyOn(localStorage, 'getItem');
    const write = vi.spyOn(localStorage, 'setItem');
    const source = socialSource(client);
    const signal = new AbortController().signal;
    expect(await source.directory(signal)).toEqual(directory);
    expect(client.directory).toHaveBeenCalledWith(signal);
    expect(await source.profile(account)).toEqual(directory);
    expect(client.profile).toHaveBeenCalledWith(account);
    await expect(source.directory()).rejects.toThrow('offline');
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(await socialSource().directory()).toEqual(local);
  });

  it('starts private with seeded public-only profile details', async () => {
    const state = await readSocial();
    expect(state.account).toEqual({
      username: '', email: '', phone: '',
      visibility: { name: 'private', username: 'private', email: 'private', phone: 'private' },
      setupComplete: false,
    });
    expect(state.directory.rahul).toMatchObject({ username: 'rahul_s', phone: '+91 90000 00001' });
    expect(state.directory.rahul.visibility.email).toBe('private');
    expect(state.directory.rahul.email).toBe('');
    expect(friendProfile(state, 'rahul')).toMatchObject({
      username: 'rahul_s', description: 'Always planning the next road trip.', email: '', phone: '',
    });
    expect(friendProfile(state, 'unknown person')).toEqual({
      username: '', email: '', phone: '',
      visibility: { name: 'private', username: 'private', email: 'private', phone: 'private' },
      provided: { username: false, email: false, phone: false },
    });
  });

  it('saves an optional one-line description and strips contact details from public profiles', async () => {
    const updated = await updateAccountProfile({
      username: 'satya.m', description: '  Slow mornings and long walks.  ', email: 'private@example.test', phone: '+91 90000 00009',
      visibility: { name: 'private', username: 'public', email: 'public', phone: 'public' },
    });
    expect(updated.account.description).toBe('Slow mornings and long walks.');
    expect(selfPublicProfile(updated)).toMatchObject({
      username: 'satya.m', description: 'Slow mornings and long walks.', email: '', phone: '',
    });
    expect(JSON.stringify(selfPublicProfile(updated))).not.toContain('private@example.test');
    const empty = await updateAccountProfile({ ...updated.account, description: '' });
    expect(empty.account.description).toBe('');
    expect(selfPublicProfile(empty)?.description).toBeUndefined();
    await expect(updateAccountProfile({ ...updated.account, description: 'Two\nlines' })).rejects.toThrow();
    await expect(updateAccountProfile({ ...updated.account, description: 'x'.repeat(101) })).rejects.toThrow();
  });

  it('saves validated account details and their public visibility', async () => {
    const stale = await readSocial();
    const updated = await updateAccountProfile({
      username: 'satya.m', email: 'satyam@example.test', phone: '+91 90000 00009',
      visibility: { name: 'public', username: 'public', email: 'private', phone: 'private' },
    });
    expect(updated.account.setupComplete).toBe(true);
    expect(stale.account.setupComplete).toBe(false);
    expect(await readSocial()).toEqual(updated);
    expect(selfPublicProfile(updated)?.username).toBe('satya.m');
    const stored = JSON.parse(storage.get(socialStorageKey)!);
    expect(stored.directory.rahul.email).toBe('');
  });

  it('rejects malformed fields and falls back safely on corrupted storage', async () => {
    const base = {
      email: '', phone: '', visibility: { name: 'public', username: 'public', email: 'public', phone: 'public' },
    } as const;
    await expect(updateAccountProfile({ ...base, username: 'a!' })).rejects.toThrow();
    await expect(updateAccountProfile({ ...base, username: 'valid_user', email: 'not-an-email' })).rejects.toThrow();
    await expect(updateAccountProfile({ ...base, username: 'valid_user', phone: '12' })).rejects.toThrow();

    storage.set(socialStorageKey, '{bad json');
    const fallback = await readSocial();
    expect(fallback.account.setupComplete).toBe(false);
    expect(fallback.directory.rahul.username).toBe('rahul_s');
  });

  it('validates public field formats', () => {
    expect(validUsername('')).toBe(true);
    expect(validUsername('rahul_s')).toBe(true);
    expect(validUsername('ab')).toBe(false);
    expect(validUsername('has space')).toBe(false);
    expect(validEmail('')).toBe(true);
    expect(validEmail('friend@example.test')).toBe(true);
    expect(validEmail('nope')).toBe(false);
    expect(validPhone('')).toBe(true);
    expect(validPhone('+91 90000 00001')).toBe(true);
    expect(validPhone('123')).toBe(false);
    expect(validPhone('1234567890123456')).toBe(false);
  });
});
