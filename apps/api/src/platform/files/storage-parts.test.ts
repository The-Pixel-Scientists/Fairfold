// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files sent in parts (ADR 0065), against a fake fetch: the write key under
// quarantine/ alone, what each call says to the store, and which of the
// store's answers are refused.

import { describe, expect, it } from 'vitest';

import { Secret } from '../../config.ts';
import { createStorage, createUploadStorage, dropUpload, quarantineKey } from './storage.ts';

const TENANT = '11111111-1111-4111-8111-111111111111';
const FILE = '33333333-3333-4333-8333-333333333333';
const KEY = quarantineKey(TENANT, FILE);

const key = (accessKeyId: string) => ({
  accessKeyId,
  secretAccessKey: new Secret(`${accessKeyId}-secret`),
});
const settings = {
  endpoint: new URL('http://127.0.0.1:8333'),
  region: 'us-east-1',
  bucket: 'tps-files',
  write: key('writer'),
  read: key('reader'),
  scanner: key('scanner'),
  removal: key('remover'),
};

function store(...answers: Response[]) {
  const calls: { method: string; url: URL; body: unknown; key: string | undefined }[] = [];
  const fetchImpl = ((url: URL, init: RequestInit) => {
    calls.push({
      method: init.method ?? '',
      url,
      body: init.body,
      key: /Credential=([^/]+)\//.exec(new Headers(init.headers).get('authorization') ?? '')?.[1],
    });
    return Promise.resolve(answers.shift() ?? new Response(null));
  }) as unknown as typeof fetch;
  return { calls, uploads: createUploadStorage(settings, fetchImpl), fetchImpl };
}

describe('an upload in parts', () => {
  it('begins, sends parts, and puts them together with the write key', async () => {
    const { calls, uploads } = store(
      new Response('<R><UploadId>abc-123</UploadId></R>'),
      new Response(null, { headers: { etag: '"one"' } }),
      new Response('<CompleteMultipartUploadResult/>'),
    );
    expect(await uploads.begin(KEY)).toBe('abc-123');
    expect(await uploads.putPart(KEY, 'abc-123', 1, Buffer.from('x'))).toBe('"one"');
    await uploads.complete(KEY, 'abc-123', ['"one"', '"two"']);

    expect(calls.map(({ method, url }) => `${method} ${url.pathname}${url.search}`)).toEqual([
      `POST /tps-files/${KEY}?uploads=`,
      `PUT /tps-files/${KEY}?partNumber=1&uploadId=abc-123`,
      `POST /tps-files/${KEY}?uploadId=abc-123`,
    ]);
    expect(calls.every((call) => call.key === 'writer')).toBe(true);
    expect(String(calls[2]?.body)).toBe(
      '<CompleteMultipartUpload>' +
        '<Part><PartNumber>1</PartNumber><ETag>"one"</ETag></Part>' +
        '<Part><PartNumber>2</PartNumber><ETag>"two"</ETag></Part>' +
        '</CompleteMultipartUpload>',
    );
  });

  it('reaches quarantine/ alone, and no other key reaches quarantine/', async () => {
    const { calls, uploads, fetchImpl } = store();
    await expect(uploads.begin(`clean/${TENANT}/${FILE}`)).rejects.toThrow('not ours');
    await expect(uploads.delete(`withheld/${TENANT}/${FILE}`)).rejects.toThrow('not ours');
    await expect(uploads.begin(`quarantine/${TENANT}/../${FILE}`)).rejects.toThrow('not ours');
    // What a download reads through.
    await expect(createStorage(settings, fetchImpl).get(KEY)).rejects.toThrow('not ours');
    expect(calls).toEqual([]);
  });

  it('refuses an answer that is not what was asked for, and a receipt that is not one', async () => {
    await expect(store(new Response('<R/>')).uploads.begin(KEY)).rejects.toThrow('no name');
    await expect(
      store(new Response(null)).uploads.putPart(KEY, 'a', 1, Buffer.from('x')),
    ).rejects.toThrow('no receipt');
    // S3 may answer 200 and then report a failure in the body.
    await expect(
      store(new Response('<Error><Code>InternalError</Code></Error>')).uploads.complete(KEY, 'a', [
        '"one"',
      ]),
    ).rejects.toThrow('could not put an upload together');
    const { calls, uploads } = store();
    await expect(uploads.complete(KEY, 'a', ['</ETag><x>'])).rejects.toThrow('receipt');
    expect(calls).toEqual([]);
  });

  it('takes an upload the store has already put together as finished', async () => {
    const done = store(new Response('', { status: 404 }), new Response(null));
    await done.uploads.complete(KEY, 'abc', ['"one"']);
    expect(done.calls.map(({ method, url }) => `${method} ${url.pathname}`)).toEqual([
      `POST /tps-files/${KEY}`,
      `HEAD /tps-files/${KEY}`,
    ]);
    const gone = store(new Response('', { status: 404 }), new Response(null, { status: 404 }));
    await expect(gone.uploads.complete(KEY, 'abc', ['"one"'])).rejects.toThrow('status 404');
  });

  it('drops the parts and the object of an upload never marked finished', async () => {
    const { calls, uploads } = store(
      new Response('', { status: 404 }),
      new Response(null, { status: 204 }),
    );
    await dropUpload(uploads, KEY, { storage_upload_id: 'abc', finished_at: null });
    expect(calls.map(({ method, url }) => `${method} ${url.search}`)).toEqual([
      'DELETE ?uploadId=abc',
      'DELETE ',
    ]);
  });

  it('drops an upload, and takes one already gone as dropped', async () => {
    const { calls, uploads } = store(
      new Response(null, { status: 204 }),
      new Response('', { status: 404 }),
      new Response('', { status: 500 }),
    );
    await uploads.abort(KEY, 'abc');
    await uploads.abort(KEY, 'abc');
    await expect(uploads.abort(KEY, 'abc')).rejects.toThrow('status 500');
    expect(calls[0]?.method).toBe('DELETE');
    expect(calls[0]?.url.search).toBe('?uploadId=abc');
  });
});
