import { z } from 'zod';

export const visibilitySchema = z.enum(['public', 'private']);
export type Visibility = z.infer<typeof visibilitySchema>;

export const profileFields = ['name', 'username', 'email', 'phone'] as const;
export type ProfileField = (typeof profileFields)[number];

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

/**
 * Fields another person is allowed to see. Private values are never sent to
 * friends; `provided` only reveals that a field exists so the UI can say
 * "Private" instead of "Not set" without exposing the value.
 */
export const profileProvidedSchema = z.object({
  username: z.boolean(),
  email: z.boolean(),
  phone: z.boolean(),
});
export type ProfileProvided = z.infer<typeof profileProvidedSchema>;

export const publicProfileSchema = z.object({
  username: z.string().max(30),
  email: z.string().max(254),
  phone: z.string().max(24),
  visibility: profileVisibilitySchema,
  provided: profileProvidedSchema,
});
export type PublicProfile = z.infer<typeof publicProfileSchema>;

export const accountProfileSchema = z.object({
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

export function toPublicProfile(account: AccountProfile): PublicProfile {
  return {
    username: account.username,
    email: account.email,
    phone: account.phone,
    visibility: account.visibility,
    provided: {
      username: account.username.trim().length > 0,
      email: account.email.trim().length > 0,
      phone: account.phone.trim().length > 0,
    },
  };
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
