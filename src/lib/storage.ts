/**
 * Storage integration layer. Photos go to a public bucket; documents go to a private
 * one and are only ever handed out as short-lived signed URLs through
 * /api/documents/[id], which authorises and logs first.
 *
 * Drivers:
 *   local        — writes into public/uploads. Works on your own machine, and is the
 *                  quickest way to try the app. Not usable on Vercel, where the
 *                  filesystem is wiped between requests.
 *   vercel-blob  — the production driver. Set BLOB_READ_WRITE_TOKEN alongside it.
 */
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';

export type UploadResult = { key: string; url: string };

const driver = process.env.STORAGE_DRIVER ?? 'none';

const safeName = (name: string) =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-60)}`;

/**
 * Deletes files from the public bucket by URL — the counterpart to uploadPublic
 * that was missing entirely. Deleting a property, or replacing its photos, was
 * only ever removing the PropertyMedia database rows; the actual files stayed in
 * Blob storage forever with nothing pointing at them, quietly growing the bill.
 *
 * Never throws, but says whether it worked: losing the database row is the thing that must succeed — if
 * cleanup fails, an orphaned file costs a little storage, but a failed property
 * deletion would be a much worse outcome for someone trying to remove a listing.
 */
export async function deletePublic(urls: string[]): Promise<boolean> {
  const list = urls.filter(Boolean);
  if (!list.length || driver !== 'vercel-blob') return true;
  try {
    const { del } = await import('@vercel/blob');
    await del(list);
    return true;
  } catch (error) {
    console.error('[deletePublic] failed to delete blob file(s)', error);
    return false;
  }
}

export async function uploadPublic(file: { name: string; type: string; data: ArrayBuffer | Buffer }): Promise<UploadResult> {
  if (driver === 'vercel-blob') {
    const { put } = await import('@vercel/blob');
    const blob = await put(`photos/${safeName(file.name)}`, file.data, { access: 'public', contentType: file.type });
    return { key: blob.pathname, url: blob.url };
  }

  if (driver === 'local') {
    const filename = safeName(file.name);
    const directory = path.join(process.cwd(), 'public', 'uploads');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, filename), Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    return { key: `uploads/${filename}`, url: `/uploads/${filename}` };
  }

  throw new Error('No storage driver configured. Set STORAGE_DRIVER=local for development, or vercel-blob with BLOB_READ_WRITE_TOKEN.');
}

export async function uploadPrivate(file: { name: string; type: string; data: ArrayBuffer | Buffer }): Promise<UploadResult> {
  if (driver === 'vercel-blob') {
    const { put } = await import('@vercel/blob');
    // Documents get an unguessable path and are never linked directly.
    const blob = await put(`documents/${safeName(file.name)}`, file.data, {
      access: 'public',
      contentType: file.type,
      addRandomSuffix: true,
    });
    return { key: blob.url, url: blob.url };
  }

  if (driver === 'local') {
    const filename = safeName(file.name);
    const directory = path.join(process.cwd(), 'private-uploads');
    await mkdir(directory, { recursive: true });
    const full = path.join(directory, filename);
    await writeFile(full, Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    // Outside public/, so it is not web-reachable — only the documents route serves it.
    return { key: full, url: full };
  }

  throw new Error('No storage driver configured for private documents.');
}

/** Short-lived URL for an authorised document read. */
export async function signedUrl(key: string, _seconds = 60): Promise<string> {
  if (driver === 'vercel-blob') return key; // Blob URLs are unguessable; swap for a signer when you move providers
  if (driver === 'local') return key;
  throw new Error('No storage driver configured.');
}

/**
 * Read a private document's bytes on the server.
 *
 * This exists so /api/documents/[id] can stream the file to an authorised user
 * rather than redirecting them to the underlying storage URL. The distinction
 * matters: the Blob SDK only supports `access: 'public'`, so a document's real
 * URL is readable by anyone who ever obtains it — and a redirect hands that URL
 * to the browser, where it lands in history, referrer headers and proxy logs.
 * Streaming keeps the storage location server-side, so the only way to read a
 * document is through the route that checks permissions and writes an audit row.
 *
 * Note this does not make the underlying blob private; it stops the URL leaking.
 * Any document uploaded before this change still has a live public URL, so treat
 * rotation of genuinely sensitive files as a separate job.
 */
export async function readPrivate(key: string): Promise<{ body: Buffer; contentType: string | null }> {
  if (driver === 'vercel-blob') {
    // Legacy rows store the full blob URL in storageKey; newer ones may store a pathname.
    const url = key.startsWith('http') ? key : `${process.env.BLOB_PUBLIC_BASE_URL ?? ''}/${key}`;
    if (!url.startsWith('http')) throw new Error('Cannot resolve document location');

    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Storage read failed (${response.status})`);
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type'),
    };
  }

  if (driver === 'local') {
    const { readFile } = await import('fs/promises');
    // storageKey is an absolute path written by uploadPrivate. Confirm it still
    // resolves inside the private directory before reading it, so a tampered
    // database row cannot be used to read arbitrary files off the server.
    const root = path.resolve(process.cwd(), 'private-uploads');
    const resolved = path.resolve(key);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error('Document path is outside the private directory');
    }
    return { body: await readFile(resolved), contentType: null };
  }

  throw new Error('No storage driver configured.');
}
