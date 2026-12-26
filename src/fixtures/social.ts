import type { PublicProfile } from '../contracts/social';

/**
 * Synthetic friend profiles for the local preview. Only values marked public are
 * stored; hidden fields stay absent so the preview never holds someone else's
 * private contact details. `provided` lets the UI label them Private rather
 * than Not set.
 */
export const seedDirectory: Record<string, PublicProfile> = {
  rahul: {
    username: 'rahul_s', description: 'Always planning the next road trip.', email: '', phone: '+91 90000 00001',
    visibility: { name: 'public', username: 'public', email: 'private', phone: 'public' },
    provided: { username: true, email: true, phone: true },
  },
  priya: {
    username: 'priya.m', description: 'Coffee, films and long walks.', email: 'priya@example.test', phone: '',
    visibility: { name: 'public', username: 'public', email: 'public', phone: 'private' },
    provided: { username: true, email: true, phone: false },
  },
  nisha: {
    username: '', description: '', email: 'nisha@example.test', phone: '',
    visibility: { name: 'public', username: 'private', email: 'public', phone: 'private' },
    provided: { username: true, email: true, phone: false },
  },
  aman: {
    username: '', email: '', phone: '',
    visibility: { name: 'public', username: 'private', email: 'private', phone: 'private' },
    provided: { username: true, email: true, phone: true },
  },
  aditi: {
    username: 'aditi_r', email: '', phone: '',
    visibility: { name: 'public', username: 'public', email: 'private', phone: 'private' },
    provided: { username: true, email: true, phone: false },
  },
  dev: {
    username: 'dev.codes', email: '', phone: '',
    visibility: { name: 'private', username: 'public', email: 'private', phone: 'private' },
    provided: { username: true, email: false, phone: false },
  },
};
