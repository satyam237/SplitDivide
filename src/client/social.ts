import {
  accountProfileSchema, emptyPublicProfile, privateVisibility, socialStateSchema,
  toPublicProfile, type AccountProfile, type PublicProfile, type SocialState,
} from '../contracts/social';
import { personKey } from '../domain/social';
import type { SocialClient } from '../contracts/messaging';
import { seedDirectory } from '../fixtures/social';

export const socialStorageKey = 'splitdvide:social:1';
export const socialChangedEvent = 'splitdvide:social-changed';

/** Select once by workspace mode. Errors in shared mode must never open the local demo. */
export function socialSource(client?: Pick<SocialClient, 'directory' | 'profile'>) {
  return client ?? { directory: readSocial, profile: updateAccountProfile };
}

function starterState(): SocialState {
  return {
    account: {
      username: '', email: '', phone: '',
      visibility: privateVisibility(),
      setupComplete: false,
    },
    directory: structuredClone(seedDirectory),
  };
}

function loadState(): SocialState {
  const raw = localStorage.getItem(socialStorageKey);
  if (raw === null) return starterState();
  try {
    return socialStateSchema.parse(JSON.parse(raw));
  } catch {
    // Corrupted local data must not crash the whole workspace.
    return starterState();
  }
}

function persistState(state: SocialState) {
  localStorage.setItem(socialStorageKey, JSON.stringify(socialStateSchema.parse(state)));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(socialChangedEvent));
}

export async function readSocial(): Promise<SocialState> {
  return loadState();
}

export type AccountProfileInput = Omit<AccountProfile, 'setupComplete'> & { setupComplete?: boolean };

export async function updateAccountProfile(input: AccountProfileInput): Promise<SocialState> {
  const current = loadState();
  const account = accountProfileSchema.parse({ ...input, setupComplete: input.setupComplete ?? true });
  const next = { ...current, account };
  persistState(next);
  return next;
}

export function friendProfile(state: SocialState | null, key: string): PublicProfile {
  const profile = state?.directory[personKey(key)];
  return profile ? toPublicProfile(profile) : emptyPublicProfile();
}

export function selfPublicProfile(state: SocialState | null): PublicProfile | null {
  return state ? toPublicProfile(state.account) : null;
}

export function emptyFriendProfile(): PublicProfile {
  return emptyPublicProfile();
}
