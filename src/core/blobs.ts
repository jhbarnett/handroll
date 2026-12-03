// Content-addressed bytes in R2 under blobs/<sha-256 hex>. Written once, shared by every version and app with the same content.
import type { BlobsCore } from '../contract';

const key = (blob: string) => `blobs/${blob}`;

export const blobs: BlobsCore = {
  async put(env, bytes) {
    const blob = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (!(await env.FILES.head(key(blob)))) await env.FILES.put(key(blob), bytes);
    return { blob, size: bytes.byteLength };
  },

  async get(env, blob) {
    return (await env.FILES.get(key(blob)))?.body ?? null;
  },
};
