import { createHash } from 'node:crypto';

/** SHA-1 of `blob <length>\0` followed by the bytes. This is how git names a file's content. */
export function gitBlobSha(bytes: Uint8Array): string {
  return createHash('sha1')
    .update(`blob ${bytes.byteLength}\0`, 'utf8')
    .update(bytes)
    .digest('hex');
}

export type DecodedBlob =
  | { readonly kind: 'text'; readonly content: string; readonly bytes: Uint8Array }
  | { readonly kind: 'binary' }
  | { readonly kind: 'not_utf8' };

/**
 * Decodes bytes as UTF-8 without normalization. A BOM stays in the string and line endings are untouched,
 * so hashing the string's UTF-8 encoding gives the same digest as hashing the original bytes.
 */
export function decodeText(bytes: Uint8Array): DecodedBlob {
  if (bytes.includes(0)) return { kind: 'binary' };
  try {
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { kind: 'text', content, bytes };
  } catch {
    return { kind: 'not_utf8' };
  }
}

/** Decodes the base64 body of a GitHub blob response. Returns null if it is not valid base64 of the declared size. */
export function decodeBase64Blob(content: string, declaredSize: number): Uint8Array | null {
  const compact = content.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) return null;
  const bytes = Buffer.from(compact, 'base64');
  return bytes.byteLength === declaredSize ? bytes : null;
}
