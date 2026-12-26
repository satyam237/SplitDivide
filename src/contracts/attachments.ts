import { z } from 'zod';

export const attachmentTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'] as const;
export type AttachmentType = typeof attachmentTypes[number];
export const MAX_ATTACHMENT_BYTES = 5_000_000;
export const MAX_ATTACHMENTS = 3;

export const attachmentMetaSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9-]+$/), name: z.string().trim().min(1).max(120),
  type: z.enum(attachmentTypes), size: z.int().positive().max(MAX_ATTACHMENT_BYTES),
});
export type AttachmentMeta = z.infer<typeof attachmentMetaSchema>;
export type AttachmentClient = {
  upload(groupId: string, file: File): Promise<AttachmentMeta>;
  read(id: string): Promise<Blob>;
};

/** Trust the bytes, never the declared type or file extension. */
export function sniffAttachmentType(bytes: Uint8Array): AttachmentType | null {
  const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
  if (bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-') return 'application/pdf';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6)))) return 'image/gif';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** Keep only a printable base file name; never a path or control sequence. */
export function sanitizeAttachmentName(raw: string): string | null {
  const base = raw.replace(/^.*[\\/]/u, '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .replace(/\s+/gu, ' ').trim().replace(/^\.+/u, '');
  if (!base) return null;
  return base.slice(0, 120).trim();
}

export function attachmentLabel(type: AttachmentType) {
  return type === 'application/pdf' ? 'PDF' : 'Image';
}

export function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 102.4) / 10} KB`;
  return `${Math.round(size / 104_857.6) / 10} MB`;
}
