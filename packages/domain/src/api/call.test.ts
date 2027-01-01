// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { fileNameMessages, fileRefusalMessages } from '../files/messages.ts';
import { fileViewSchema } from '../files/view.ts';
import { idSchema } from '../id.ts';
import { messages } from '../platform/messages.ts';
import {
  call,
  upload,
  type Fetch,
  type UploadFile,
  type UploadOptions,
  type UploadRequest,
} from './call.ts';
import { idempotencyProblems, ProblemError } from './problem.ts';
import { defineRoute, type JsonRouteContract, type UploadRouteContract } from './route.ts';

const ID = '0b7c4a1e-5d2f-4c8e-9a3b-6f1d2e4c8a90';

const updateProgramme = defineRoute({
  method: 'PATCH',
  path: '/console/programmes/:programmeId',
  audience: 'console',
  module: 'grants',
  summary: 'Change a programme',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
  params: z.strictObject({ programmeId: idSchema }),
  query: z.strictObject({ stage: z.array(z.string()).optional(), note: z.string().optional() }),
  body: z.strictObject({ title: z.string().min(1) }),
  responses: { 200: z.object({ id: idSchema, title: z.string() }) },
});

const signOut = defineRoute({
  method: 'POST',
  path: '/auth/sign-out',
  audience: 'auth',
  module: 'platform',
  summary: 'Sign out',
  permission: null,
  scope: null,
  session: 'any',
  responses: { 204: null },
});

function answering(status: number, body?: unknown) {
  return vi.fn<Fetch>(() =>
    Promise.resolve({
      status,
      json: () =>
        body === undefined ? Promise.reject(new Error('No body')) : Promise.resolve(body),
    }),
  );
}

async function failure(promise: Promise<unknown>): Promise<ProblemError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error;
    throw error;
  }
  throw new Error('Expected the call to fail.');
}

const input = {
  params: { programmeId: ID },
  query: { stage: ['intake', 'review'], note: 'a&b c' },
  body: { title: 'Community Spaces Fund' },
};

describe('call', () => {
  it('sends JSON same-origin to the API path and returns the parsed answer', async () => {
    const fetch = answering(200, { id: ID, title: 'Community Spaces Fund', secret: 'x' });
    const result = await call(updateProgramme, input, { fetch });
    expect(result).toEqual({ id: ID, title: 'Community Spaces Fund' });
    expect(fetch).toHaveBeenCalledWith(
      `/api/console/programmes/${ID}?stage=intake&stage=review&note=a%26b%20c`,
      {
        method: 'PATCH',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: '{"title":"Community Spaces Fund"}',
        credentials: 'same-origin',
        redirect: 'error',
      },
    );
  });

  it('sends no body when the route takes none, and returns nothing for 204', async () => {
    const fetch = answering(204);
    await expect(call(signOut, {}, { fetch })).resolves.toBeUndefined();
    expect(fetch.mock.calls[0]?.[1]).toEqual({
      method: 'POST',
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      redirect: 'error',
    });
  });

  it('says when the copy it changed was last changed, on a route that asks (ADR 0089)', async () => {
    const openedAt = '2026-12-24T09:00:00.000Z';
    const fetch = answering(200, { id: ID, title: 'Community Spaces Fund' });
    const guarded = { ...updateProgramme, refusesStale: true } as const;
    await call(guarded, input, { fetch, openedAt });
    await call(guarded, input, { fetch });
    // @ts-expect-error A form cannot forget to say when its copy was read.
    const forgets = () => call(guarded, input);
    expect(forgets).toBeTypeOf('function');
    expect(fetch.mock.calls.map(([, init]) => init.headers['Opened-At'])).toEqual([
      openedAt,
      undefined,
    ]);
    await expect(call(updateProgramme, input, { fetch, openedAt })).rejects.toThrow(TypeError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('names each save that had no answer with the next one from the same copy (#1225)', async () => {
    const openedAt = '2026-12-24T09:00:00.000Z';
    const guarded = { ...updateProgramme, refusesStale: true } as const;
    const offline = answering(200);
    offline.mockRejectedValue(new TypeError('Failed to fetch'));
    const sent: { id: string | undefined; before: string | undefined }[] = [];
    const save = async (fetch: ReturnType<typeof answering>, from: string | undefined) => {
      await call(guarded, input, { fetch, openedAt: from }).catch(() => undefined);
      const headers = fetch.mock.lastCall?.[1].headers ?? {};
      sent.push({ id: headers['Save-Id'], before: headers['Unanswered-Saves'] });
    };
    await save(offline, openedAt);
    await save(answering(502), openedAt);
    // The API's own refusal is an answer.
    await save(answering(409), openedAt);
    await save(answering(409), openedAt);
    // Neither another copy nor a save that replaces what is there names any.
    await save(answering(409), '2026-12-24T10:00:00.000Z');
    await save(answering(409), undefined);
    const [first, second] = sent.map(({ id }) => id);
    expect(new Set([first, second, sent[2]?.id]).size).toBe(3);
    const both = `${String(first)},${String(second)}`;
    expect(sent.map(({ before }) => before)).toEqual([
      undefined,
      first,
      both,
      both,
      undefined,
      undefined,
    ]);
    expect(sent[5]?.id).toBeUndefined();
  });

  it('takes a base path, and refuses one that is not a plain path', async () => {
    const fetch = answering(204);
    await call(signOut, {}, { fetch, basePath: '' });
    await call(signOut, {}, { fetch, basePath: '/api/v1' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/auth/sign-out',
      '/api/v1/auth/sign-out',
    ]);
    for (const basePath of ['api', '/api/', '//evil.example', 'https://evil.example', '/api/..']) {
      await expect(call(signOut, {}, { fetch, basePath })).rejects.toThrow(TypeError);
    }
  });

  it('refuses a route whose path does not start with its audience', async () => {
    const fetch = answering(204);
    for (const path of ['/health', '//evil.example/auth/sign-out', 'auth/sign-out', '/api/auth']) {
      const route = { ...signOut, path } as JsonRouteContract;
      await expect(call(route, {}, { fetch })).rejects.toThrow(TypeError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a route that answers a raw body, before sending anything', async () => {
    const fetch = answering(200, {});
    const stylesheet = { ...signOut, method: 'GET', responses: { 200: { raw: ['text/css'] } } };
    // @ts-expect-error call() takes only routes that answer JSON or nothing.
    await expect(call(stylesheet, {}, { fetch })).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never repeats a record key the contract refused', async () => {
    const answers = z.record(z.string().regex(/^f_[a-z]+$/), z.string());
    const route = defineRoute({ ...updateProgramme, body: z.strictObject({ answers }) });
    const body = { answers: { '<b>hunter2</b>': 'x' } };
    const error = await failure(
      call(route, { params: input.params, query: {}, body }, { fetch: answering(200) }),
    );
    expect(error.errors).toEqual([{ field: 'body.answers', message: 'This value is not valid.' }]);
  });

  it('refuses a dot segment or an object in the URL, even if a contract would let it through', async () => {
    // Contracts built without defineRoute(), so the route rules have not run.
    const looseParams = {
      ...signOut,
      path: '/auth/things/:thingId',
      params: z.strictObject({ thingId: z.string() }),
    } as JsonRouteContract;
    const looseQuery = {
      ...signOut,
      query: z.strictObject({ filter: z.strictObject({ stage: z.string() }) }),
    } as JsonRouteContract;
    const fetch = answering(204);
    for (const thingId of ['', '.', '..']) {
      const error = await failure(call(looseParams, { params: { thingId } } as never, { fetch }));
      expect(error).toMatchObject({ status: 400, detail: messages.requestFailed });
    }
    const error = await failure(
      call(looseQuery, { query: { filter: { stage: 'x' } } } as never, { fetch }),
    );
    expect(error).toMatchObject({ status: 400, detail: messages.requestFailed });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses input the contract refuses, before sending anything', async () => {
    const fetch = answering(200);
    const error = await failure(
      call(
        updateProgramme,
        { ...input, params: { programmeId: 'x' }, body: { title: '' } },
        { fetch },
      ),
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(error.status).toBe(400);
    expect(error.detail).toBe(messages.fixFields);
    expect(error.errors).toEqual([
      { field: 'params.programmeId', message: 'This id is not valid.' },
      { field: 'body.title', message: 'Enter at least 1 character.' },
    ]);
  });

  it('turns a problem response into the error, with its fields and request id', async () => {
    const problem = {
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'Some fields are not valid. Fix the fields listed and try again.',
      requestId: 'req-1',
      errors: [{ field: 'body.title', message: 'Enter text.' }],
    };
    const error = await failure(call(updateProgramme, input, { fetch: answering(400, problem) }));
    expect(error).toMatchObject({
      status: 400,
      detail: problem.detail,
      requestId: 'req-1',
      errors: problem.errors,
    });
  });

  it('gives plain words when the answer is not a problem, or not what the contract says', async () => {
    const gateway = await failure(call(updateProgramme, input, { fetch: answering(502) }));
    expect(gateway).toMatchObject({ status: 502, detail: messages.serviceFailed, requestId: null });
    const teapot = await failure(call(updateProgramme, input, { fetch: answering(418, '<html>') }));
    expect(teapot.detail).toBe(messages.requestFailed);
    const undeclared = await failure(call(updateProgramme, input, { fetch: answering(201, {}) }));
    expect(undeclared.detail).toBe(messages.serviceFailed);
    const wrongShape = await failure(
      call(updateProgramme, input, { fetch: answering(200, { id: 1 }) }),
    );
    expect(wrongShape.detail).toBe(messages.serviceFailed);
  });

  it('says so when the API cannot be reached', async () => {
    const offline = vi.fn<Fetch>(() => Promise.reject(new TypeError('Failed to fetch')));
    const error = await failure(call(signOut, {}, { fetch: offline }));
    expect(error).toMatchObject({ status: 0, detail: messages.noConnection });
  });
});

const createProgramme = defineRoute({
  method: 'POST',
  idempotent: true,
  path: '/console/programmes',
  audience: 'console',
  module: 'grants',
  summary: 'Create a programme',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
  body: z.strictObject({ title: z.string().min(1) }),
  responses: { 201: z.object({ id: idSchema, title: z.string() }) },
});

const created = { id: ID, title: 'Community Spaces Fund' };
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const GIVEN = '5e1f0c2a-7b3d-4a9e-8c6f-1d2b3a4c5e6f';

/** Answers each request with the next of `answers`: a status and body, or a failure to connect. */
function answeringInTurn(...answers: ([number, unknown?] | 'offline')[]) {
  let next = 0;
  return vi.fn<Fetch>(() => {
    const answer = answers[Math.min(next++, answers.length - 1)];
    if (answer === undefined || answer === 'offline') {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    const [status, body] = answer;
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  });
}

function keysSent(fetch: ReturnType<typeof answeringInTurn>): (string | undefined)[] {
  return fetch.mock.calls.map(([, init]) => init.headers['Idempotency-Key']);
}

const reused = {
  type: idempotencyProblems.reused.type,
  title: idempotencyProblems.reused.title,
  status: 409,
  detail: idempotencyProblems.reused.detail,
  requestId: 'req-3',
};

describe('call on an idempotent route (ADR 0028)', () => {
  const body = { body: { title: 'Community Spaces Fund' } };

  it('sends one new key per call, and nothing else changes', async () => {
    const fetch = answeringInTurn([201, created]);
    await expect(call(createProgramme, body, { fetch })).resolves.toEqual(created);
    await call(createProgramme, body, { fetch });
    const [first, second] = keysSent(fetch);
    expect(first).toMatch(KEY);
    expect(second).toMatch(KEY);
    expect(second).not.toBe(first);
    expect(fetch.mock.calls[0]?.[1]).toEqual({
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'Idempotency-Key': first,
      },
      body: '{"title":"Community Spaces Fund"}',
      credentials: 'same-origin',
      redirect: 'error',
    });
  });

  it("sends the caller's key as given, in lower case", async () => {
    const fetch = answeringInTurn([201, created]);
    await call(createProgramme, body, { fetch, idempotencyKey: GIVEN });
    await call(createProgramme, body, { fetch, idempotencyKey: GIVEN.toUpperCase() });
    expect(keysSent(fetch)).toEqual([GIVEN, GIVEN]);
  });

  it('refuses a key that is not a version 4 or 7 uuid, without sending or repeating it', async () => {
    const fetch = answeringInTurn([201, created]);
    for (const idempotencyKey of ['', 'my-key-123', '00000000-0000-0000-0000-000000000000']) {
      const error = await call(createProgramme, body, { fetch, idempotencyKey }).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(TypeError);
      if (idempotencyKey !== '') expect((error as Error).message).not.toContain(idempotencyKey);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retries a failure to connect or a gateway answer twice, with the same key and body', async () => {
    const fetch = answeringInTurn('offline', [503], [201, created]);
    await expect(call(createProgramme, body, { fetch })).resolves.toEqual(created);
    expect(fetch).toHaveBeenCalledTimes(3);
    const [first] = fetch.mock.calls;
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe(first?.[0]);
      expect(init).toEqual(first?.[1]);
    }
  });

  it('gives up after two retries, with the key on the error to try again', async () => {
    for (const status of [502, 503, 504]) {
      const fetch = answeringInTurn([status]);
      const error = await failure(call(createProgramme, body, { fetch, idempotencyKey: GIVEN }));
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(error).toMatchObject({
        status,
        detail: messages.serviceFailed,
        idempotencyKey: GIVEN,
      });
    }
    const offline = answeringInTurn('offline');
    const error = await failure(call(createProgramme, body, { fetch: offline }));
    expect(offline).toHaveBeenCalledTimes(3);
    expect(error).toMatchObject({ status: 0, detail: messages.noConnection });
    expect(error.idempotencyKey).toBe(keysSent(offline)[0]);
  });

  it('never retries any other answer', async () => {
    for (const status of [400, 404, 409, 422, 429, 500]) {
      const fetch = answeringInTurn([status]);
      const error = await failure(call(createProgramme, body, { fetch }));
      expect(fetch, String(status)).toHaveBeenCalledTimes(1);
      expect(error.idempotencyKey).toBe(keysSent(fetch)[0]);
    }
  });

  it('turns each idempotency problem into its type, status and catalogue words', async () => {
    const inProgress = { ...reused, type: idempotencyProblems.inProgress.type, detail: 'Wait.' };
    const cases = [
      [reused, messages.keyReused],
      [inProgress, messages.keyInProgress],
    ] as const;
    for (const [problem, detail] of cases) {
      const error = await failure(
        call(createProgramme, body, { fetch: answeringInTurn([409, problem]) }),
      );
      expect(error).toMatchObject({ status: 409, type: problem.type, detail, requestId: 'req-3' });
    }
    const unknown = { ...reused, type: '/problems/something-else', detail: 'Unknown.' };
    const error = await failure(
      call(createProgramme, body, { fetch: answeringInTurn([409, unknown]) }),
    );
    expect(error).toMatchObject({ type: 'about:blank', detail: messages.requestFailed });
  });

  it('never shows the key or a sent value in the words of a problem', async () => {
    const title = 'Hartley Lane Allotment Society 7731';
    const echo = `${GIVEN} ${title}`;
    const problem = {
      ...reused,
      title: echo,
      detail: echo,
      errors: [{ field: 'x', message: echo }],
    };
    const fetch = answeringInTurn([409, problem]);
    const error = await failure(
      call(createProgramme, { body: { title } }, { fetch, idempotencyKey: GIVEN }),
    );
    const words = JSON.stringify([error.message, error.detail, error.errors]);
    expect(words).not.toContain(GIVEN);
    expect(words).not.toContain(title);
    expect(error.idempotencyKey).toBe(GIVEN);
  });
});

describe('call on a route that is not idempotent', () => {
  it('sends no key and never retries, even when given one', async () => {
    const fetch = answeringInTurn([503], [200, created]);
    const error = await failure(call(updateProgramme, input, { fetch, idempotencyKey: GIVEN }));
    expect(error).toMatchObject({ status: 503, idempotencyKey: null });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(keysSent(fetch)).toEqual([undefined]);
    const offline = answeringInTurn('offline');
    await failure(call(signOut, {}, { fetch: offline }));
    expect(offline).toHaveBeenCalledTimes(1);
  });
});

const attach = defineRoute({
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/files',
  audience: 'portal',
  module: 'grants',
  summary: 'Attach a file to an application',
  permission: 'grants.applications.apply',
  scope: 'own_application',
  params: z.strictObject({ applicationId: idSchema }),
  body: { raw: ['application/octet-stream'], maxBytes: 1024 },
  responses: { 201: fileViewSchema },
});

const view = {
  id: ID,
  name: 'Accounts 2025.pdf',
  type: 'application/pdf',
  bytes: 800,
  uploadedAt: '2026-10-09T10:15:00Z',
};

/** The part of XMLHttpRequest upload() uses, answered by the test. */
class FakeRequest implements UploadRequest {
  method = '';
  url = '';
  headers: Record<string, string> = {};
  sent: UploadFile | undefined;
  aborted = false;
  status = 0;
  responseText = '';
  responseURL = '';
  upload: UploadRequest['upload'] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  send(body: UploadFile): void {
    this.sent = body;
  }

  abort(): void {
    this.aborted = true;
    this.onabort?.();
  }

  answer(status: number, body?: unknown, responseURL = this.url): void {
    this.status = status;
    this.responseText = body === undefined ? '' : JSON.stringify(body);
    this.responseURL = responseURL;
    this.onload?.();
  }
}

/** The part of an AbortSignal upload() uses, with a way to abort it. */
function abortable() {
  const listeners = new Set<() => void>();
  const signal = {
    aborted: false,
    reason: undefined as unknown,
    listeners,
    addEventListener: (_type: 'abort', listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: 'abort', listener: () => void) => listeners.delete(listener),
    abort(reason: unknown) {
      signal.aborted = true;
      signal.reason = reason;
      for (const listener of listeners) listener();
    },
  };
  return signal;
}

const file: UploadFile = { name: ' Accounts 2025.pdf ', size: 800 };

function start(options: UploadOptions = {}, chosen: UploadFile = file) {
  const requests: FakeRequest[] = [];
  const request = () => {
    const made = new FakeRequest();
    requests.push(made);
    return made;
  };
  const promise = upload(attach, { params: { applicationId: ID } }, chosen, {
    request,
    ...options,
  });
  const first = (): FakeRequest => {
    const [made] = requests;
    if (made === undefined) throw new Error('Nothing was sent.');
    return made;
  };
  return { promise, requests, request: first };
}

describe('upload', () => {
  it('sends the bytes same-origin with the name in File-Name, and reports progress', async () => {
    const progress: [number, number][] = [];
    const { promise, request } = start({
      onProgress: (sent, total) => progress.push([sent, total]),
    });
    const sent = request();
    expect(sent.method).toBe('POST');
    expect(sent.url).toBe(`/api/portal/applications/${ID}/files`);
    expect(sent.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/octet-stream',
      'File-Name': 'Accounts%202025.pdf',
      'Idempotency-Key': expect.stringMatching(KEY) as string,
    });
    expect(sent.sent).toBe(file);
    sent.upload.onprogress?.({ loaded: 400 });
    sent.upload.onprogress?.({ loaded: 900 });
    expect(progress).toEqual([
      [400, 800],
      [800, 800],
    ]);
    sent.answer(201, view);
    await expect(promise).resolves.toEqual(view);
  });

  it('parses the answer with the route schema, as call() does', async () => {
    const extra = start();
    extra.request().answer(201, { ...view, storageKey: 'clean/x' });
    expect(await failure(extra.promise)).toMatchObject({
      status: 201,
      detail: messages.serviceFailed,
    });
    const notJson = start();
    notJson.request().answer(201);
    expect((await failure(notJson.promise)).detail).toBe(messages.serviceFailed);
  });

  it('turns a problem into the error, with its words and request id', async () => {
    const { promise, request } = start();
    const problem = {
      type: 'about:blank',
      title: 'Unprocessable Content',
      status: 422,
      detail: fileRefusalMessages.infected,
      requestId: 'req-2',
    };
    request().answer(422, problem);
    expect(await failure(promise)).toMatchObject({
      status: 422,
      detail: fileRefusalMessages.infected,
      requestId: 'req-2',
    });
    const gateway = start();
    gateway.request().answer(502, '<html>');
    expect(await failure(gateway.promise)).toMatchObject({
      status: 502,
      detail: messages.serviceFailed,
    });
  });

  it('turns a network error or a redirect into no connection', async () => {
    const offline = start();
    offline.request().onerror?.();
    expect(await failure(offline.promise)).toMatchObject({
      status: 0,
      detail: messages.noConnection,
    });
    const redirected = start();
    redirected.request().answer(201, view, '/sign-in');
    expect(await failure(redirected.promise)).toMatchObject({
      status: 0,
      detail: messages.noConnection,
    });
  });

  it('aborts on the signal with its reason, and lets go of the signal when done', async () => {
    const signal = abortable();
    const { promise, request } = start({ signal });
    const reason = new Error('Cancelled');
    signal.abort(reason);
    expect(request().aborted).toBe(true);
    await expect(promise).rejects.toBe(reason);
    expect(signal.listeners.size).toBe(0);

    const later = abortable();
    const done = start({ signal: later });
    done.request().answer(201, view);
    await done.promise;
    expect(later.listeners.size).toBe(0);
  });

  it('sends nothing when the signal has already aborted', async () => {
    const signal = abortable();
    const reason = new Error('Cancelled');
    signal.abort(reason);
    const { promise, requests } = start({ signal });
    await expect(promise).rejects.toBe(reason);
    expect(requests).toEqual([]);
  });

  it('sends record ids in the query, checked as call() checks them', async () => {
    const withQuery = { ...attach, query: z.strictObject({ personId: idSchema }) };
    const request = new FakeRequest();
    const send = (personId: string) =>
      upload(withQuery, { params: { applicationId: ID }, query: { personId } }, file, {
        request: () => request,
      });
    expect(await failure(send('x'))).toMatchObject({ status: 400, detail: messages.fixFields });
    void send(ID).catch(() => undefined);
    expect(request.url).toMatch(new RegExp(`\\?personId=${ID}$`));
  });

  it('refuses a bad name, a file over the limit or bad params, before sending', async () => {
    for (const [chosen, detail] of [
      [{ name: 'a/b.pdf', size: 1 }, fileNameMessages.characters],
      [{ name: ' ', size: 1 }, fileNameMessages.length],
      [{ name: 'big.pdf', size: 1025 }, fileRefusalMessages.too_large],
    ] as const) {
      const { promise, requests } = start({}, chosen);
      expect(await failure(promise)).toMatchObject({ status: 400, detail });
      expect(requests).toEqual([]);
    }
    const request = vi.fn(() => new FakeRequest());
    const bad = upload(attach, { params: { applicationId: 'x' } }, file, { request });
    expect(await failure(bad)).toMatchObject({ status: 400, detail: messages.fixFields });
    expect(request).not.toHaveBeenCalled();
  });

  it('takes only routes with the raw upload kind, and call() refuses them', async () => {
    const request = vi.fn(() => new FakeRequest());
    const json = { ...attach, body: z.strictObject({ title: z.string() }) };
    const tooLarge = { ...attach, body: { raw: ['application/octet-stream'], maxBytes: 2 ** 40 } };
    for (const route of [json, tooLarge]) {
      await expect(
        upload(route as unknown as UploadRouteContract, {}, file, { request }),
      ).rejects.toThrow(TypeError);
    }
    expect(request).not.toHaveBeenCalled();
    const fetch = answering(201, view);
    await expect(call(attach as unknown as JsonRouteContract, {}, { fetch })).rejects.toThrow(
      TypeError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends a new key each time, or the caller's, and puts it on the error", async () => {
    const first = start();
    const second = start({ idempotencyKey: GIVEN });
    const key = first.request().headers['Idempotency-Key'];
    expect(key).toMatch(KEY);
    expect(second.request().headers['Idempotency-Key']).toBe(GIVEN);
    first.request().onerror?.();
    expect(await failure(first.promise)).toMatchObject({ status: 0, idempotencyKey: key });
    second.request().answer(409, reused);
    expect(await failure(second.promise)).toMatchObject({
      type: idempotencyProblems.reused.type,
      detail: messages.keyReused,
      idempotencyKey: GIVEN,
    });
    await expect(start({ idempotencyKey: 'x' }).promise).rejects.toThrow(TypeError);
  });

  it('takes a base path, as call() does', async () => {
    const { request } = start({ basePath: '' });
    expect(request().url).toBe(`/portal/applications/${ID}/files`);
    await expect(start({ basePath: '//evil.example' }).promise).rejects.toThrow(TypeError);
  });
});
