// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The object store (ADR 0047, ADR 0030): calls over `fetch`, path-style, to
// the configured endpoint only, never following a redirect. Each key pair
// has its own client, so a key is used for one purpose: the write key puts
// under clean/ and holds files sent in parts under quarantine/ until they
// are scanned (ADR 0065), the read key gets under clean/, the scanner key reads and
// writes under withheld/ and reads clean/, and the removal key lists, heads
// and deletes under both prefixes. An error says what failed and never
// repeats the key, the endpoint or the store's reply.

import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';

import { SafeError } from '../../serialize-error.ts';
import { sha256Hex, signRequest } from './sign.ts';
import type { FileSettings, StorageKey } from './settings.ts';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CLEAN_KEY = new RegExp(`^clean/${UUID}/${UUID}$`);
const QUARANTINE_KEY = new RegExp(`^quarantine/${UUID}/${UUID}$`);
const WITHHELD_KEY = new RegExp(`^withheld/${UUID}/${UUID}$`);
const PREFIX = new RegExp(`^(?:clean|withheld)/${UUID}/$`);

const PUT_TIMEOUT_MS = 30_000;
/** A file of up to 100 MiB, streamed from one key to another. */
const COPY_TIMEOUT_MS = 180_000;
/** Putting the parts together, which some stores do before they answer. */
const COMPLETE_TIMEOUT_MS = 60_000;
/** How long storage may take to start answering a call. */
const CALL_TIMEOUT_MS = 10_000;

/** The store's own words, kept to the characters that need no escaping in an address or in XML. */
const UPLOAD_ID = /<UploadId>([A-Za-z0-9._~+/=-]{1,1024})<\/UploadId>/;
const RECEIPT = /^"?[A-Za-z0-9+/=._-]{1,190}"?$/;

const EMPTY_HASH = sha256Hex('');

export const cleanKey = (tenant: string, file: string): string => `clean/${tenant}/${file}`;
/** Where a file sent in parts waits for its scan (ADR 0065). Nothing is ever served from here. */
export const quarantineKey = (tenant: string, file: string): string =>
  `quarantine/${tenant}/${file}`;
export const withheldKey = (tenant: string, file: string): string => `withheld/${tenant}/${file}`;

/** The put and streamed get the file service uses, for `clean/` objects. */
export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Writes a stream whose size and hash are known. The caller checks both as the bytes go by. */
  putStream(key: string, content: StreamedContent): Promise<void>;
  /** The object's bytes as a stream, or null if there is no such object. */
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
}

export interface StreamedContent {
  readonly body: ReadableStream<Uint8Array>;
  readonly bytes: number;
  /** SHA-256, which a store that checks it holds the bytes to. */
  readonly sha256: Buffer;
}

/** What sending a file in parts needs, for `quarantine/` objects (ADR 0065). */
export interface UploadStorage {
  /** Opens an upload and returns the store's name for it. */
  begin(key: string): Promise<string>;
  /** Stores part `number` (from 1) and returns the store's receipt for it. */
  putPart(key: string, upload: string, number: number, bytes: Uint8Array): Promise<string>;
  /**
   * Puts the parts together, by their receipts in order. The object does not
   * exist until then. Asked again after it worked, it is done.
   */
  complete(key: string, upload: string, receipts: readonly string[]): Promise<void>;
  /** Drops an upload and the parts that arrived. One already gone is not an error. */
  abort(key: string, upload: string): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  delete(key: string): Promise<void>;
}

/**
 * Drops all of an upload. One not marked finished may still have been put
 * together, by a request that failed afterwards, so the object goes either way.
 */
export async function dropUpload(
  storage: Pick<UploadStorage, 'abort' | 'delete'>,
  key: string,
  upload: { readonly storage_upload_id: string; readonly finished_at: Date | null },
): Promise<void> {
  if (upload.finished_at === null) await storage.abort(key, upload.storage_upload_id);
  await storage.delete(key);
}

/** What a key pair may do, to the prefixes it is allowed. */
export interface ObjectClient extends UploadStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  putStream(key: string, content: StreamedContent): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  /** When the object last changed, or null if there is none. */
  head(key: string): Promise<Date | null>;
  delete(key: string): Promise<void>;
  /** Every key under `prefix` (`clean/<tenant id>/`), a page at a time. */
  list(prefix: string): AsyncGenerator<string>;
  /** Whether the bucket keeps versions, enabled or suspended. */
  versioned(): Promise<boolean>;
}

type Where = FileSettings['storage'];

function objectClient(
  settings: Pick<Where, 'endpoint' | 'region' | 'bucket'>,
  key: StorageKey,
  allowed: readonly RegExp[],
  fetchImpl: typeof fetch,
  now: () => Date,
): ObjectClient {
  const check = (objectKey: string): string => {
    if (!allowed.some((pattern) => pattern.test(objectKey))) {
      throw new SafeError('Storage was given a key that is not ours.');
    }
    return objectKey;
  };
  const bucketUrl = (query: Record<string, string>): URL => {
    const url = new URL(`/${settings.bucket}`, settings.endpoint);
    url.search = new URLSearchParams(query).toString();
    return url;
  };
  const call = async (
    method: 'GET' | 'PUT' | 'POST' | 'HEAD' | 'DELETE',
    url: URL,
    body?: Uint8Array | StreamedContent,
    timeoutMs = CALL_TIMEOUT_MS,
  ) => {
    const streamed = body !== undefined && 'sha256' in body ? body : undefined;
    const whole = streamed === undefined ? (body as Uint8Array | undefined) : undefined;
    const headers = await signRequest({
      method,
      url,
      region: settings.region,
      key,
      payloadHash:
        streamed?.sha256.toString('hex') ?? (whole === undefined ? EMPTY_HASH : sha256Hex(whole)),
      now: now(),
      query: Object.fromEntries(url.searchParams),
    });
    // The timeout covers the wait for the answer, not the body that follows.
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    try {
      return await fetchImpl(url, {
        method,
        headers:
          streamed === undefined
            ? headers
            : { ...headers, 'content-length': String(streamed.bytes) },
        ...(whole === undefined ? {} : { body: whole }),
        ...(streamed === undefined ? {} : { body: streamed.body, duplex: 'half' }),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error) {
      throw new SafeError('Storage could not be reached.', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  };
  const refuse = async (response: Response, what: string): Promise<never> => {
    await response.body?.cancel();
    throw new SafeError(`Storage refused ${what} with status ${String(response.status)}.`);
  };
  const objectUrl = (objectKey: string, query: Record<string, string> = {}): URL => {
    const url = new URL(`/${settings.bucket}/${check(objectKey)}`, settings.endpoint);
    url.search = new URLSearchParams(query).toString();
    return url;
  };

  return {
    async put(objectKey, bytes) {
      const response = await call('PUT', objectUrl(objectKey), bytes, PUT_TIMEOUT_MS);
      await response.body?.cancel();
      if (!response.ok) await refuse(response, 'a write');
    },

    async putStream(objectKey, content) {
      const response = await call('PUT', objectUrl(objectKey), content, COPY_TIMEOUT_MS);
      await response.body?.cancel();
      if (!response.ok) await refuse(response, 'a write');
    },

    async begin(objectKey) {
      const response = await call('POST', objectUrl(objectKey, { uploads: '' }));
      if (!response.ok) return refuse(response, 'an upload');
      const upload = UPLOAD_ID.exec(await response.text())?.[1];
      if (upload === undefined) throw new SafeError('Storage gave no name for an upload.');
      return upload;
    },

    async putPart(objectKey, upload, number, bytes) {
      const url = objectUrl(objectKey, { partNumber: String(number), uploadId: upload });
      const response = await call('PUT', url, bytes, PUT_TIMEOUT_MS);
      await response.body?.cancel();
      if (!response.ok) return refuse(response, 'a part');
      const receipt = response.headers.get('etag') ?? '';
      if (!RECEIPT.test(receipt)) throw new SafeError('Storage gave no receipt for a part.');
      return receipt;
    },

    async complete(objectKey, upload, receipts) {
      if (!receipts.every((receipt) => RECEIPT.test(receipt))) {
        throw new SafeError('An upload was given a receipt that is not one.');
      }
      const parts = receipts.map(
        (receipt, index) =>
          `<Part><PartNumber>${String(index + 1)}</PartNumber><ETag>${receipt}</ETag></Part>`,
      );
      const body = Buffer.from(
        `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`,
      );
      const url = objectUrl(objectKey, { uploadId: upload });
      const response = await call('POST', url, body, COMPLETE_TIMEOUT_MS);
      if (response.status === 404) {
        // The store forgets an upload once it is an object, as when an earlier answer was lost.
        const object = await call('HEAD', objectUrl(objectKey));
        if (object.ok) {
          await response.body?.cancel();
          return;
        }
      }
      if (!response.ok) return refuse(response, 'a finished upload');
      // A store may answer 200 and then say in the body that it failed.
      if (!(await response.text()).includes('<CompleteMultipartUploadResult')) {
        throw new SafeError('Storage could not put an upload together.');
      }
    },

    async abort(objectKey, upload) {
      const response = await call('DELETE', objectUrl(objectKey, { uploadId: upload }));
      await response.body?.cancel();
      if (!response.ok && response.status !== 404) await refuse(response, 'a cancelled upload');
    },

    async get(objectKey) {
      const response = await call('GET', objectUrl(objectKey));
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok || response.body === null) return refuse(response, 'a read');
      return response.body;
    },

    async head(objectKey) {
      const response = await call('HEAD', objectUrl(objectKey));
      if (response.status === 404) return null;
      if (!response.ok) return refuse(response, 'a read');
      const modified = new Date(response.headers.get('last-modified') ?? '');
      // An object whose age is unknown is treated as new, so the sweep keeps it.
      return Number.isNaN(modified.getTime()) ? now() : modified;
    },

    async delete(objectKey) {
      const response = await call('DELETE', objectUrl(objectKey));
      await response.body?.cancel();
      if (!response.ok && response.status !== 404) await refuse(response, 'a delete');
    },

    async *list(prefix) {
      if (!PREFIX.test(prefix)) throw new SafeError('Storage was given a prefix that is not ours.');
      let token: string | undefined;
      do {
        const response = await call(
          'GET',
          bucketUrl({
            'list-type': '2',
            prefix,
            ...(token === undefined ? {} : { 'continuation-token': token }),
          }),
        );
        if (!response.ok) return refuse(response, 'a list');
        const xml = await response.text();
        for (const [, found] of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
          if (found !== undefined && found.startsWith(prefix)) yield found;
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
          ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1]
          : undefined;
      } while (token !== undefined);
    },

    async versioned() {
      const response = await call('GET', bucketUrl({ versioning: '' }));
      if (!response.ok) return refuse(response, 'a read');
      return /<Status>(?:Enabled|Suspended)<\/Status>/.test(await response.text());
    },
  };
}

/** The file service's storage: the write key puts and the read key gets, `clean/` objects only. */
export function createStorage(
  settings: Where,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Storage {
  const writer = objectClient(settings, settings.write, [CLEAN_KEY], fetchImpl, now);
  const reader = objectClient(settings, settings.read, [CLEAN_KEY], fetchImpl, now);
  return {
    put: (key, bytes) => writer.put(key, bytes),
    putStream: (key, content) => writer.putStream(key, content),
    get: (key) => reader.get(key),
  };
}

/** The scanner's key: reads `clean/` and `withheld/`, and writes `withheld/` only. */
export function createScannerStorage(
  settings: Where,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Storage {
  const reads = objectClient(settings, settings.scanner, [CLEAN_KEY, WITHHELD_KEY], fetchImpl, now);
  const writes = objectClient(settings, settings.scanner, [WITHHELD_KEY], fetchImpl, now);
  return {
    get: (key) => reads.get(key),
    put: (key, bytes) => writes.put(key, bytes),
    putStream: (key, content) => writes.putStream(key, content),
  };
}

/** The write key again, for `quarantine/` alone: the parts of a file and the whole of it until its scan (ADR 0065). */
export function createUploadStorage(
  settings: Where,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): UploadStorage {
  return objectClient(settings, settings.write, [QUARANTINE_KEY], fetchImpl, now);
}

/** The worker's removal key: lists, heads and deletes under `clean/` and `withheld/`. */
export function createRemovalStorage(
  settings: Where,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Pick<ObjectClient, 'head' | 'delete' | 'list' | 'versioned'> {
  if (settings.removal === undefined) throw new SafeError('The removal key is not set.');
  return objectClient(settings, settings.removal, [CLEAN_KEY, WITHHELD_KEY], fetchImpl, now);
}

/** All of a stream, or null if it is longer than `max` bytes. */
export async function readAll(
  stream: ReadableStream<Uint8Array>,
  max: number = MAX_FILE_BYTES,
): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > max) {
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
