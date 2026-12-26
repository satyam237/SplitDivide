import { z } from 'zod';

export const visibilitySchema = z.enum(['public', 'private']);
export type Visibility = z.infer<typeof visibilitySchema>;

export const profileVisibilitySchema = z.object({
  name: visibilitySchema,
  username: visibilitySchema,
  email: visibilitySchema,
  phone: visibilitySchema,
});
export type ProfileVisibility = z.infer<typeof profileVisibilitySchema>;

export function validUsername(value: string): boolean {
  return value === '' || /^[a-zA-Z0-9_.]{3,30}$/.test(value);
}

export function validEmail(value: string): boolean {
  return value === '' || (value.length <= 254 && z.email().safeParse(value).success);
}

export function validPhone(value: string): boolean {
  if (value === '') return true;
  if (value.length > 24 || !/^\+?[0-9][0-9\s().-]*$/.test(value)) return false;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

const usernameField = z.string().trim().max(30)
  .refine(validUsername, 'Use 3–30 letters, numbers, dots or underscores.');
const emailField = z.string().trim().max(254)
  .refine(validEmail, 'Enter a valid email address.');
const phoneField = z.string().trim().max(24)
  .refine(validPhone, 'Use 7–15 digits, with an optional + prefix.');

export const descriptionLimit = 100;
const description = z.string().trim().max(descriptionLimit).regex(/^[^\r\n\u2028\u2029]*$/u)
  .refine(value => !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value)).optional();

// Keep the legacy directory shape readable by older clients. Contact details
// are account-only, including whether they have been provided.
export const profileProvidedSchema = z.object({
  username: z.boolean(),
  email: z.boolean(),
  phone: z.boolean(),
});
export type ProfileProvided = z.infer<typeof profileProvidedSchema>;

export const publicProfileSchema = z.object({
  description,
  username: z.string().max(30),
  email: z.string().max(254),
  phone: z.string().max(24),
  visibility: profileVisibilitySchema,
  provided: profileProvidedSchema,
});
export type PublicProfile = z.infer<typeof publicProfileSchema>;

export const accountProfileSchema = z.object({
  description,
  username: usernameField,
  email: emailField,
  phone: phoneField,
  visibility: profileVisibilitySchema,
  setupComplete: z.boolean(),
});
export type AccountProfile = z.infer<typeof accountProfileSchema>;

export const socialStateSchema = z.object({
  account: accountProfileSchema,
  directory: z.record(z.string(), publicProfileSchema),
});
export type SocialState = z.infer<typeof socialStateSchema>;

export function privateVisibility(): ProfileVisibility {
  return { name: 'private', username: 'private', email: 'private', phone: 'private' };
}

export function emptyPublicProfile(): PublicProfile {
  return {
    username: '', email: '', phone: '', visibility: privateVisibility(),
    provided: { username: false, email: false, phone: false },
  };
}

export function visibleUsername(profile: { username: string; visibility: Pick<ProfileVisibility, 'username'> }) {
  return profile.visibility.username === 'public' ? profile.username : '';
}

export function toPublicProfile(account: Pick<AccountProfile, 'username' | 'description' | 'visibility'>): PublicProfile {
  const profile = emptyPublicProfile();
  profile.username = visibleUsername(account);
  profile.visibility.username = account.visibility.username;
  profile.provided.username = Boolean(profile.username);
  if (account.description) profile.description = account.description;
  return profile;
}

/** An envelope is the only chat data persisted; plaintext never leaves memory. */
export const chatEnvelopeSchema = z.object({
  id: z.string().min(1).max(64),
  sender: z.enum(['me', 'friend']),
  sentAt: z.iso.datetime(),
  iv: z.string().min(1).max(64),
  ciphertext: z.string().min(1).max(12_000),
});
export type ChatEnvelope = z.infer<typeof chatEnvelopeSchema>;

export const chatStoreSchema = z.record(z.string(), z.array(chatEnvelopeSchema).max(500));
export type ChatStore = z.infer<typeof chatStoreSchema>;
