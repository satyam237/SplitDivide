import { MAX_ATTACHMENT_BYTES, sanitizeAttachmentName, sniffAttachmentType } from '../../contracts/attachments';
import { LedgerError } from '../../contracts/shared';
import { authenticateSync, syncResponse, type SyncDeps } from './handlers';

const statuses = { forbidden: 403, conflict: 409, invalid: 400, unavailable: 503, disabled: 503, shared: 409, limited: 429 } as const;

export function createAttachmentsHandler(deps: SyncDeps) {
  return async (request: Request) => {
    try {
      const account = await authenticateSync(deps, request);
      if (account instanceof Response) return account;
      const store = deps.store();
      if (request.method === 'GET') {
        const id = new URL(request.url).searchParams.get('id') ?? '';
        const stored = await store.getAttachment(account, id);
        const body = new Uint8Array(stored.bytes);
        return new Response(body.buffer, { status: 200, headers: {
          'Content-Type': stored.meta.type,
          'Content-Length': String(stored.bytes.byteLength),
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(stored.meta.name)}`,
          'Cache-Control': 'private, no-store, max-age=0', Vary: 'Authorization',
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        } });
      }
      if (request.method !== 'POST') return syncResponse({ code: 'invalid' }, 405);
      const groupId = request.headers.get('x-splitdvide-group') ?? '';
      if (!/^[a-zA-Z0-9-]{1,64}$/.test(groupId)) throw new LedgerError('invalid');
      let decodedName: string;
      try { decodedName = decodeURIComponent(request.headers.get('x-splitdvide-name') ?? ''); }
      catch { throw new LedgerError('invalid'); }
      const name = sanitizeAttachmentName(decodedName);
      if (!name) throw new LedgerError('invalid');
      const declaredLength = request.headers.get('content-length');
      if (declaredLength && Number(declaredLength) > MAX_ATTACHMENT_BYTES) throw new LedgerError('invalid');
      const reader = request.body?.getReader();
      if (!reader) throw new LedgerError('invalid');
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_ATTACHMENT_BYTES) {
          void reader.cancel().catch(() => {});
          throw new LedgerError('invalid');
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      // The bytes decide the type; a declared type must agree with them.
      const mime = sniffAttachmentType(bytes);
      if (!mime) throw new LedgerError('invalid');
      const declared = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
        .replace(/^image\/(jpg|pjpeg)$/, 'image/jpeg');
      if (declared && declared !== 'application/octet-stream' && declared !== mime) throw new LedgerError('invalid');
      const meta = await store.putAttachment(account, groupId, { name, mime, bytes });
      return syncResponse(meta, 201);
    } catch (error) {
      const code = error instanceof LedgerError ? error.code : 'unavailable';
      return syncResponse({ code }, statuses[code]);
    }
  };
}
