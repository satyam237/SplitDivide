import { z } from 'zod';
import { accountProfileSchema, publicProfileSchema, type AccountProfile } from './social';
import type { syncAck } from './sync';

const id = z.uuid();
const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const device = z.strictObject({
  id,
  publicKey: z.strictObject({ kty: z.literal('EC'), crv: z.literal('P-256'), x: coordinate, y: coordinate }),
});
const membership = z.strictObject({ groupId: z.string().min(1).max(64), memberId: z.string().min(1).max(64) });
const peer = z.strictObject({ id, memberships: z.array(membership), profile: publicProfileSchema,
  name: z.string().min(1).max(36).optional(), friend: z.boolean().optional(),
  request: z.enum(['sent', 'received']).optional() });
export const peopleSchema = z.array(z.strictObject({
  id, name: z.string().min(1).max(36), username: z.string().max(30),
})).max(20);
export type Person = z.infer<typeof peopleSchema>[number];
const friendAction = z.enum(['send', 'accept', 'dismiss']);
export type FriendAction = z.infer<typeof friendAction>;
const friendInviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const friendInviteSchema = z.strictObject({
  token: friendInviteToken, expiresAt: z.iso.datetime(),
});
export const friendInviteStatusSchema = z.strictObject({ alreadyAdded: z.boolean() });
type FriendInviteStatus = z.infer<typeof friendInviteStatusSchema>;
export const directorySchema = z.strictObject({ selfId: id, account: accountProfileSchema, peers: z.array(peer) });

// Only encrypted copies travel over the wire. Reject accidental plaintext or private-key fields.
const copy = z.strictObject({
  deviceId: id,
  iv: z.string().regex(/^[A-Za-z0-9+/]{16}$/),
  ciphertext: z.string().min(24).max(8100).regex(/^[A-Za-z0-9+/]+={0,2}$/).refine(s => s.length % 4 === 0),
});
const outbound = z.strictObject({ id, senderDeviceId: id, copies: z.array(copy).min(2).max(24) });
const stored = outbound.extend({ senderId: id, sentAt: z.iso.datetime() });
export const conversationSchema = z.strictObject({
  selfId: id, peerId: id, ownDevices: z.array(device).max(12), peerDevices: z.array(device).max(12),
  messages: z.array(stored).max(100),
});
export const socialRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('directory') }),
  z.strictObject({ type: z.literal('searchPeople'), query: z.string().trim().min(2).max(36).regex(/^[^\u0000\uD800-\uDFFF]+$/u) }),
  z.strictObject({ type: z.literal('friendRequest'), peerId: id, action: friendAction }),
  z.strictObject({ type: z.literal('profile'), account: accountProfileSchema.strict() }),
  z.strictObject({ type: z.literal('register'), device }),
  z.strictObject({ type: z.literal('conversation'), peerId: id }),
  z.strictObject({ type: z.literal('send'), peerId: id, message: outbound }),
  z.strictObject({ type: z.literal('friendInvite') }),
  z.strictObject({ type: z.literal('friendInviteStatus'), token: friendInviteToken }),
  z.strictObject({ type: z.literal('acceptFriend'), token: friendInviteToken }),
]);
export type SocialDevice = z.infer<typeof device>;
export type SocialPeer = z.infer<typeof peer>;
export type Directory = z.infer<typeof directorySchema>;
export type EncryptedCopy = z.infer<typeof copy>;
export type OutboundMessage = z.infer<typeof outbound>;
export type StoredMessage = z.infer<typeof stored>;
export type Conversation = z.infer<typeof conversationSchema>;
export type SocialRequest = z.infer<typeof socialRequestSchema>;
export type SocialResponse = Person[] | Directory | Conversation | FriendInviteStatus
  | z.infer<typeof friendInviteSchema> | z.infer<typeof syncAck>;
export interface SocialClient {
  accountId: string;
  directory(signal?: AbortSignal): Promise<Directory>;
  searchPeople(query: string, signal?: AbortSignal): Promise<Person[]>;
  friendRequest(peerId: string, action: FriendAction): Promise<Directory>;
  profile(account: AccountProfile): Promise<Directory>;
  register(device: SocialDevice): Promise<void>;
  conversation(peerId: string, signal?: AbortSignal): Promise<Conversation>;
  send(peerId: string, message: OutboundMessage): Promise<void>;
  friendInvite(): Promise<{ token: string; expiresAt: string }>;
  friendInviteStatus(token: string, signal?: AbortSignal): Promise<FriendInviteStatus>;
  acceptFriend(token: string): Promise<FriendInviteStatus>;
}
