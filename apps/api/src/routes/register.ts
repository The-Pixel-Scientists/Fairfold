// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Registers API routes from their contracts (ADR 0004). A contract says what
// a route accepts, answers and needs; this file turns it into a Fastify route
// whose requests are validated strictly and whose responses are encoded
// through the contract's schema, and puts the policy (../policy) in front of
// the handler. A handler gets only what the contract and the policy give it:
// the parsed input, the context, and for a console or portal route the
// request's tenant transaction. It never checks access itself.

import {
  apiBasePath,
  clientChange,
  clientReach,
  idempotencyHeadersSchema,
  idempotencyKeyHeader,
  idempotencyKeySchema,
  isRawBody,
  openedAtHeadersSchema,
  problemSchema,
  rawUploadContentType,
  proposalOf,
  rawUploadRequestBody,
  uncheckedProblems,
  type Proposable,
  type RawBody,
  type RawUploadBody,
  type RouteContract,
} from '@pixel-scientists/domain/api';
import {
  decodeFileNameHeader,
  fileNameHeader,
  MAX_FILE_BYTES,
} from '@pixel-scientists/domain/files';
import { messages, modules } from '@pixel-scientists/domain/platform';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  FastifySchema,
  RouteGenericInterface,
  RouteOptions,
} from 'fastify';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type {
  AuditFor,
  MemberContext,
  PolicyContext,
  RequestContext,
  SessionRead,
} from '../context.ts';
import type { InTenant, TenantTransaction } from '../database.ts';
import type { WorkflowService } from '../platform/approvals/index.ts';
import type { Admission, FileService, UploadGate } from '../platform/files/index.ts';
import { clientNetwork } from '../limits/client-key.ts';
import { ApiError, handleError, handleNotFound, PROBLEM_CONTENT_TYPE } from '../problems.ts';
import {
  asMember,
  checkMember,
  checkSession,
  type ScopeInput,
  type ScopeResolvers,
  type SessionProof,
} from '../policy/index.ts';
import { requestHash, withIdempotencyKey } from './idempotency.ts';
import { openedCopy, refuseStale, type LastChange } from './stale.ts';

type MemberAudience = 'console' | 'portal';

type Part<K extends 'params' | 'query' | 'body', C> = C extends {
  readonly [P in K]: infer S extends z.ZodType;
}
  ? { readonly [P in K]: z.output<S> }
  : { readonly [P in K]?: undefined };

/** The body of a raw upload route: the bytes, and the name from the `File-Name` header (ADR 0047). */
export interface UploadedFile {
  readonly name: string;
  readonly bytes: Buffer;
}

type BodyPart<C> = C extends { readonly body: RawUploadBody }
  ? { readonly body: UploadedFile }
  : Part<'body', C>;

/** The parsed request: only the parts the contract declares. */
export type Input<C extends RouteContract> = Part<'params', C> & Part<'query', C> & BodyPart<C>;

/** The answer of a route whose contract names raw content types: the bytes, sent as they are. */
export interface RawReply<T extends string = string> {
  readonly type: T;
  readonly body: string | Uint8Array | NodeJS.ReadableStream;
  /** Headers to add, such as `Content-Disposition`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * What a handler returns: the body of its response, which is encoded through
 * the contract, or for a raw response the content type and bytes.
 */
export type Output<C extends RouteContract> = {
  [S in keyof C['responses']]: C['responses'][S] extends z.ZodType
    ? z.output<C['responses'][S]>
    : C['responses'][S] extends RawBody
      ? RawReply<C['responses'][S]['raw'][number]>
      : undefined;
}[keyof C['responses']];

/**
 * A public route's handler gets the client network the request limits count
 * (never a header), and for an idempotent route the validated key. Its
 * database function keeps the key and replays, so it has no replay reader.
 */
export type Handler<C extends RouteContract> = C extends { readonly audience: MemberAudience }
  ? (args: { tx: TenantTransaction; context: MemberContext; input: Input<C> }) => Promise<Output<C>>
  : (
      args: { context: RequestContext; input: Input<C>; client: string } & (C extends {
        readonly idempotent: true;
      }
        ? { idempotencyKey: string }
        : unknown) &
        (C extends { readonly inboundMail: true }
          ? { authorization: string | undefined }
          : unknown),
    ) => Promise<Output<C>>;

interface HandlerArgs {
  tx?: TenantTransaction;
  context: RequestContext;
  input: ScopeInput;
  client?: string;
  idempotencyKey?: string;
  /** The relay's `Authorization` header, for an inbound mail route only (ADR 0062). */
  authorization?: string | undefined;
}

/**
 * Answers a replay of an idempotent route: the created resource as it reads
 * now, through the audience projection the route's read uses. `id` is the
 * `id` of the first response, or null where that had none.
 */
export type Replay<C extends RouteContract> = C extends { readonly audience: MemberAudience }
  ? (args: {
      tx: TenantTransaction;
      context: MemberContext;
      input: Input<C>;
      id: string | null;
    }) => Promise<Output<C>>
  : never;

/** What a route that may be proposed gives beside its handler (ADR 0082): how a person is shown the change. */
export type Proposal<C extends RouteContract> = C extends {
  readonly proposes: { readonly change: infer S extends z.ZodType };
}
  ? Proposable<
      TenantTransaction,
      MemberContext,
      Part<'params', C>['params'],
      z.output<S>,
      // What the route is sent, which is parsed through its schema before the handler sees it.
      C extends { readonly body: infer B extends z.ZodType } ? z.input<B> : undefined
    >
  : never;

/** The same, once its contract's own types are put aside. */
export type AnyProposal = Proposable<TenantTransaction, MemberContext, unknown, unknown, unknown>;

/** A contract and its handler. Make one with route(), which checks the two fit. */
export interface Route {
  readonly contract: RouteContract;
  readonly handler: (args: HandlerArgs) => Promise<unknown>;
  /** The largest request body in bytes, where the server's default is too small. */
  readonly bodyLimit?: number;
  /**
   * Required for an idempotent route (ADR 0028), and for one an API client
   * may change a record through (ADR 0066); refused on any other.
   */
  readonly replay?: (
    args: HandlerArgs & { tx: TenantTransaction; id: string | null },
  ) => Promise<unknown>;
  /** Required for a route whose contract says it may be proposed, refused on any other (ADR 0082). */
  readonly proposal?: AnyProposal;
  /** Required for a route whose contract refuses a stale save, refused on any other (ADR 0089). */
  readonly lastChange?: LastChange;
}

export function route<const C extends RouteContract>(
  contract: C,
  handler: Handler<C>,
  options: {
    bodyLimit?: number;
    replay?: Replay<C>;
    proposal?: Proposal<C>;
    lastChange?: LastChange;
  } = {},
): Route {
  return {
    contract,
    handler: handler as unknown as Route['handler'],
    ...options,
  } as Route;
}

export interface RouteDependencies {
  readSession: (request: FastifyRequest) => Promise<SessionRead>;
  inTenant: InTenant;
  resolvers: ScopeResolvers;
  /** The audit writer with the modules' subject rules. Without it, only the built-in modules' rules apply. */
  audit?: AuditFor;
  /** Binds the file service to a request as `context.files`. Without it, using it fails. */
  files?: FileService;
  /** Binds the workflow service to a request as `context.workflow`. Without it, using it fails. */
  workflow?: WorkflowService;
  /** Counts and limits raw uploads before their bodies are read. Without it, none is limited. */
  uploads?: UploadGate;
  /** The auth module's proof of a session, set on a member's transaction (ADR 0038). */
  sessionProof?: SessionProof;
}

const PROBLEM_STATUSES: Record<RouteContract['audience'], readonly number[]> = {
  console: [400, 401, 403, 404],
  portal: [400, 401, 403, 404],
  auth: [400, 401, 403, 404],
  public: [400, 404],
};

const problemResponse = {
  description: 'Problem details (RFC 9457).',
  content: { [PROBLEM_CONTENT_TYPE.split(';')[0] ?? '']: { schema: problemSchema } },
};

const FILE_NAME_DETAIL =
  'Send the file name in the File-Name header, from 1 to 200 characters, without slashes or hidden characters.';

const UPLOAD_CONTENT_TYPE =
  'Send the file as its bytes, with the content type application/octet-stream.';

const withoutStorage = () => Promise.reject(new Error('The API was built without file storage.'));

const noFiles: FileService = () => ({
  store: withoutStorage,
  send: withoutStorage,
  sendOutput: withoutStorage,
  deleteWithheld: withoutStorage,
  uploads: {
    begin: withoutStorage,
    plan: withoutStorage,
    sendPart: withoutStorage,
    finish: withoutStorage,
    status: withoutStorage,
    cancel: withoutStorage,
    take: withoutStorage,
  },
});

const withoutWorkflow = (): never => {
  throw new Error('The API was built without the workflow service.');
};

const noWorkflow: WorkflowService = () => ({
  request: withoutWorkflow,
  decide: withoutWorkflow,
  withdraw: withoutWorkflow,
  state: withoutWorkflow,
  read: withoutWorkflow,
  standing: withoutWorkflow,
  list: withoutWorkflow,
  authority: withoutWorkflow,
  holds: withoutWorkflow,
  holdersAmong: withoutWorkflow,
  describeAuthority: withoutWorkflow,
  settings: withoutWorkflow,
  setApprovers: withoutWorkflow,
});

/** A caller's context where there is no request to bind files or approvals to: using either fails. */
export const withoutServices = (caller: PolicyContext): MemberContext => ({
  ...caller,
  files: noFiles({} as never),
  workflow: noWorkflow({} as never),
});

/** Set on a route's config by registerRoutes() alone, so nothing else can pass for a contract route. */
const FROM_CONTRACT = Symbol('route registered from a contract');

interface RouteConfig {
  contract: RouteContract;
  [FROM_CONTRACT]: true;
}

export const isRegisteredFromContract = (options: Pick<RouteOptions, 'config'>): boolean =>
  (options.config as Record<symbol, unknown> | undefined)?.[FROM_CONTRACT] === true;

/** How the OpenAPI document shows a raw body: bytes, whatever their type. */
const rawSchema = z.string().meta({ format: 'binary' });

/** Text is sent as UTF-8. */
const withCharset = (type: string): string =>
  type.startsWith('text/') ? `${type}; charset=utf-8` : type;

/** Marks an operation in the OpenAPI document as taking a raw upload. */
const RAW_UPLOAD = 'x-raw-upload';

/** Marks an operation in the OpenAPI document as taking its body as a urlencoded form, never as JSON. */
const FORM_BODY = 'x-form-body';
const FORM_TYPE = 'application/x-www-form-urlencoded';

/**
 * The document's `transformObject`: swagger has no raw request body, so each marked operation gets it here,
 * and an operation that takes a form (an API client's token request, a SAML provider's answer) names the form's content type.
 */
export function documentRawUploads(document: object): object {
  const openapi = ('openapiObject' in document ? document.openapiObject : {}) as {
    paths?: Record<string, Record<string, Record<string, unknown>>>;
  };
  for (const operations of Object.values(openapi.paths ?? {})) {
    for (const [method, operation] of Object.entries(operations)) {
      const { [RAW_UPLOAD]: body, [FORM_BODY]: form, ...rest } = operation;
      if (body !== undefined) {
        operations[method] = { ...rest, requestBody: rawUploadRequestBody(body as RawUploadBody) };
      } else if (form !== undefined) {
        const requestBody = rest['requestBody'] as
          { content?: Record<string, unknown> } | undefined;
        operations[method] = {
          ...rest,
          requestBody: {
            ...requestBody,
            content: { [FORM_TYPE]: requestBody?.content?.['application/json'] },
          },
        };
      }
    }
  }
  return openapi;
}

/**
 * The document's `transform`: Zod's, then two changes.
 * A response with no content becomes a null response: Fastify's serializer needs the empty
 * `content` map, but swagger reads the first media type of it and throws on a map with none.
 * A path loses the API's base path, which the document's server carries; a route outside the
 * base path, such as a probe, names the root as its own server.
 */
export const documentRoute: typeof jsonSchemaTransform = (input) => {
  const { schema, url } = jsonSchemaTransform(input);
  const responses = (
    schema as { response?: Record<string, { content?: object; type?: string }> } | undefined
  )?.response;
  if (responses !== undefined) {
    for (const [status, { content, ...response }] of Object.entries(responses)) {
      responses[status] =
        content !== undefined && Object.keys(content).length === 0
          ? { ...response, type: 'null' }
          : { ...response, content };
    }
  }
  if (url.startsWith(`${apiBasePath}/`)) return { schema, url: url.slice(apiBasePath.length) };
  return { schema: { ...schema, servers: [{ url: '/' }] }, url };
};

const idempotent = (contract: RouteContract): boolean =>
  (contract as { idempotent?: true }).idempotent === true;

/**
 * Whether a request to the route may carry a key: every idempotent route's
 * does, and so does every API client's change, on whatever method. A
 * member's own `PUT` or `PATCH` needs none (ADR 0066).
 */
const takesKey = (contract: RouteContract): boolean =>
  idempotent(contract) || clientChange(contract);

const refusesStale = (contract: RouteContract): boolean => contract.refusesStale === true;

const needsKey = (contract: RouteContract, context: RequestContext): boolean =>
  idempotent(contract) || (clientChange(contract) && context.session?.client !== undefined);

/** The key as the OpenAPI document shows it where only an API client must send one. */
const clientKeySchema = z.object({
  [idempotencyKeyHeader.toLowerCase()]: idempotencyKeySchema.optional().meta({
    description:
      'Required from an API client: a new uuid for each change, and the same one again for a retry.',
  }),
});

/** The headers a route reads, for its schema and the OpenAPI document. */
function headersFor(contract: RouteContract): { headers?: z.ZodObject } {
  if (idempotent(contract)) return { headers: idempotencyHeadersSchema };
  if (!refusesStale(contract)) return takesKey(contract) ? { headers: clientKeySchema } : {};
  return {
    headers: takesKey(contract)
      ? clientKeySchema.extend(openedAtHeadersSchema.shape)
      : openedAtHeadersSchema,
  };
}

function schemaFor(contract: RouteContract, status: number): FastifySchema {
  const raw = contract.responses[status];
  const success = isRawBody(raw)
    ? {
        description: 'The bytes as they are.',
        content: Object.fromEntries(raw.raw.map((type) => [type, { schema: rawSchema }])),
      }
    : raw;
  return {
    tags: [modules[contract.module].label],
    summary: contract.summary,
    // Only the parts the contract declares: Fastify warns about a key that is set and empty.
    ...(contract.params === undefined ? {} : { params: contract.params }),
    // A part the contract does not declare takes nothing: an unknown query key is refused.
    querystring: contract.query ?? z.strictObject({}),
    ...headersFor(contract),
    ...(contract.body === undefined || isRawBody(contract.body) ? {} : { body: contract.body }),
    // The OpenAPI document shows a raw upload (see documentRawUploads); the handler checks its bytes.
    ...(isRawBody(contract.body) ? { [RAW_UPLOAD]: contract.body } : {}),
    // The token route takes OAuth's urlencoded form; the auth guard refuses it any other way.
    ...('clientToken' in contract ||
    ('ssoCompletion' in contract && contract.ssoCompletion === 'saml_acs')
      ? { [FORM_BODY]: true }
      : {}),
    // The document says which routes an API client may call, and the most each carries (ADR 0055, ADR 0066).
    ...(clientReach(contract) === null
      ? {}
      : { 'x-api-client': { carries: clientReach(contract) } }),
    response: {
      [status]: success ?? { description: 'No content.', content: {} },
      ...Object.fromEntries(
        [
          ...PROBLEM_STATUSES[contract.audience],
          ...(takesKey(contract) || refusesStale(contract) ? [409] : []),
        ].map((s) => [s, problemResponse]),
      ),
    },
  };
}

/** A malformed path parameter on a public route reads as an unknown tenant: one answer for both. */
function missingForBadParams(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const { validation, validationContext } = error as {
    validation?: unknown;
    validationContext?: unknown;
  };
  if (Array.isArray(validation) && validationContext === 'params') {
    request.log.info({ status: 404, reason: 'bad_slug' }, 'The request was refused');
    handleNotFound(request, reply);
    return;
  }
  handleError(error, request, reply);
}

/**
 * The one public route allowed to be idempotent (ADR 0036, proposed): its
 * database function keeps the key and the replay, so it has no replay reader.
 */
const IDEMPOTENT_PUBLIC_ROUTE = 'POST /public/tenants/:slug/forms/:formId/responses';

/**
 * Refuses, with an error that stops start-up, any route that cannot be served
 * safely: one that breaks the contract rules (so one built without
 * defineRoute() is caught), has more than one success response, or has a
 * scope rule nobody resolves.
 */
function checkRegistration(
  contract: RouteContract,
  deps: RouteDependencies,
  { replay, proposal, lastChange }: Route,
): void {
  const problems = uncheckedProblems(contract);
  if (refusesStale(contract) !== (lastChange !== undefined)) {
    problems.push(
      'A route that refuses a stale save says when its record last changed, and any other does not.',
    );
  }
  if ((proposalOf(contract) !== null) !== (proposal !== undefined)) {
    problems.push(
      'A route that may be proposed says how a person is shown the change, and any other does not.',
    );
  }
  const member = contract.audience === 'console' || contract.audience === 'portal';
  if (
    idempotent(contract) &&
    !member &&
    `${contract.method} ${contract.path}` !== IDEMPOTENT_PUBLIC_ROUTE
  ) {
    problems.push(
      'Only a console or portal route can be idempotent until ADR 0036 is accepted, and it lifts the refusal for the anonymous response route alone.',
    );
  } else if (member && takesKey(contract) !== (replay !== undefined)) {
    problems.push(
      'An idempotent route, or one an API client changes a record through, has a replay reader, and any other route has none.',
    );
  } else if (!member && replay !== undefined) {
    problems.push('Only a console or portal route has a replay reader.');
  }
  if (Object.keys(contract.responses).length !== 1) {
    problems.push('The API registers routes with exactly one success response.');
  }
  if (contract.audience === 'console' || contract.audience === 'portal') {
    if (deps.resolvers[contract.scope] === undefined) {
      problems.push(`No module registered the scope rule ${contract.scope}.`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `${contract.method} ${contract.path} cannot be registered:\n- ${problems.join('\n- ')}`,
    );
  }
}

export function registerRoutes(
  app: FastifyInstance,
  routes: readonly Route[],
  deps: RouteDependencies,
): void {
  // What each request's onRequest hook found, for its handler.
  const contexts = new WeakMap<FastifyRequest, RequestContext>();
  // The `File-Name` header of each raw upload, decoded before its body is read.
  const fileNames = new WeakMap<FastifyRequest, string>();
  // The valid `Idempotency-Key` of each request that needs one.
  const keys = new WeakMap<FastifyRequest, string>();
  // The place and charge of each raw upload that passed the upload gate.
  const admissions = new WeakMap<FastifyRequest, Admission>();

  // A raw upload's bytes, as a buffer: its route's limit is the body limit.
  if (routes.some((r) => isRawBody(r.contract.body))) {
    app.addContentTypeParser(
      rawUploadContentType,
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );
  }

  /**
   * Before the body is read: the policy in full (membership, module,
   * permission and scope) and the file name, so a caller who may not upload
   * never makes the API hold a file. The handler's own check follows, and
   * a scope rule of an upload route reads only the path parameters.
   */
  const checkBeforeUpload = async (
    contract: Extract<RouteContract, { audience: 'console' | 'portal' }>,
    request: FastifyRequest,
    context: RequestContext,
  ): Promise<void> => {
    const params = contract.params?.safeParse(request.params);
    if (params?.success === false) throw new ApiError(400, undefined, { reason: 'bad_params' });
    const header = request.headers[fileNameHeader.toLowerCase()];
    const name = decodeFileNameHeader(typeof header === 'string' ? header : undefined);
    if (name === null) throw new ApiError(400, FILE_NAME_DETAIL, { reason: 'bad_file_name' });
    const input: ScopeInput = { params: params?.data, query: undefined, body: undefined };
    const membershipId = await asMember(
      deps.inTenant,
      {
        route: contract,
        context,
        input,
        resolvers: deps.resolvers,
        audit: deps.audit,
        sessionProof: deps.sessionProof,
      },
      (_tx, caller) => Promise.resolve(caller.membership.id),
    );
    fileNames.set(request, name);
    if (deps.uploads !== undefined) {
      const admission = await deps.uploads.admit(
        request,
        membershipId,
        isRawBody(contract.body) ? contract.body.maxBytes : MAX_FILE_BYTES,
        isRawBody(contract.body) && ('part' in contract.body || 'keepsNothing' in contract.body),
      );
      admissions.set(request, admission);
      request.raw.once('close', admission.bodyRead);
    }
  };

  for (const each of routes) {
    const { contract, handler, bodyLimit, replay, lastChange } = each;
    checkRegistration(contract, deps, each);
    const rawUpload = isRawBody(contract.body) ? contract.body : undefined;
    const status = Number(Object.keys(contract.responses)[0]);
    const hasBody = contract.responses[status] !== null;
    const errorHandler: RouteOptions['errorHandler'] =
      contract.audience === 'public' && contract.params !== undefined
        ? missingForBadParams
        : undefined;

    app.route<RouteGenericInterface, RouteConfig>({
      method: contract.method,
      url: contract.path,
      config: { contract, [FROM_CONTRACT]: true },
      schema: schemaFor(contract, status),
      bodyLimit: rawUpload?.maxBytes ?? bodyLimit,
      errorHandler,
      // Before the body is read, so a caller who may not use the route gets nothing from it.
      onRequest: async (request) => {
        const read =
          contract.audience === 'public'
            ? { app: null, session: null }
            : await deps.readSession(request);
        const ignoreSession = contract.audience === 'auth' && contract.session === 'none';
        const context: RequestContext = {
          requestId: request.id,
          app: read.app,
          session: ignoreSession ? null : read.session,
        };
        checkSession(contract, context);
        contexts.set(request, context);
        if (contract.audience === 'console' || contract.audience === 'portal') {
          // A switched-off module answers 404 and a missing permission 403, whatever the request holds.
          if (rawUpload === undefined) await checkMember(deps.inTenant, contract, context);
          else await checkBeforeUpload(contract, request, context);
        }
        // A missing or malformed key is refused before the handler's transaction opens.
        if (needsKey(contract, context)) {
          const key = idempotencyKeySchema.safeParse(
            request.headers[idempotencyKeyHeader.toLowerCase()],
          );
          if (!key.success) {
            throw new ApiError(400, messages.fixFields, {
              reason: 'bad_idempotency_key',
              errors: [{ field: 'header.idempotency-key', message: messages.notValid }],
            });
          }
          keys.set(request, key.data);
        }
      },
      preValidation: (request, _reply, done) => {
        if (rawUpload !== undefined) {
          admissions.get(request)?.bodyRead();
          const name = fileNames.get(request);
          if (name === undefined || !Buffer.isBuffer(request.body)) {
            done(new ApiError(415, UPLOAD_CONTENT_TYPE, { reason: 'not_octet_stream' }));
            return;
          }
          request.body = { name, bytes: request.body } satisfies UploadedFile;
          done();
          return;
        }
        if (contract.body === undefined && request.body !== undefined) {
          done(new ApiError(400, 'This request takes no body.', { reason: 'unexpected_body' }));
          return;
        }
        done();
      },
      handler: async (request, reply) => {
        const context = contexts.get(request);
        if (context === undefined) throw new Error('The request reached its handler unchecked.');
        // Only what the contract declares: the schema validated nothing else.
        const input: ScopeInput = {
          params: contract.params === undefined ? undefined : request.params,
          query: contract.query === undefined ? undefined : request.query,
          body: contract.body === undefined ? undefined : request.body,
        };

        let body: unknown;
        if (contract.audience === 'console' || contract.audience === 'portal') {
          body = await asMember(
            deps.inTenant,
            {
              route: contract,
              context,
              input,
              resolvers: deps.resolvers,
              audit: deps.audit,
              sessionProof: deps.sessionProof,
            },
            async (tx, caller) => {
              const files = (deps.files ?? noFiles)({
                tx,
                tenant: caller.session.tenant,
                membershipId: caller.membership.id,
                audit: caller.audit,
                requestId: caller.requestId,
                afterCommit: (work) => {
                  caller.afterCommit(work);
                },
              });
              const workflow = (deps.workflow ?? noWorkflow)({
                tx,
                session: caller.session,
                membership: caller.membership,
                audit: caller.audit,
                requestId: caller.requestId,
              });
              const member = { ...caller, files, workflow };
              const routeId = `${contract.method} ${contract.path}`;
              const act = async (): Promise<unknown> => {
                if (lastChange === undefined) return handler({ tx, context: member, input });
                const membershipId = caller.membership.id;
                const by = { session: caller.session, membershipId };
                const copy = openedCopy(request.headers);
                await refuseStale(tx, lastChange, input, by, routeId, copy);
                const save = () => handler({ tx, context: member, input });
                const { saveId } = copy;
                if (saveId === undefined || caller.session.client !== undefined) return save();
                // Kept so that the person's next save is not refused for this one, if its answer is lost.
                return withIdempotencyKey(
                  tx,
                  {
                    owner: { membershipId },
                    routeId,
                    key: saveId,
                    hash: requestHash(routeId, input),
                    status,
                  },
                  save,
                  save,
                );
              };
              const key = keys.get(request);
              if (key === undefined || replay === undefined) return act();
              return withIdempotencyKey(
                tx,
                {
                  owner:
                    caller.session.client === undefined
                      ? { membershipId: caller.membership.id }
                      : { clientId: caller.session.client.id },
                  routeId,
                  key,
                  hash: requestHash(routeId, input),
                  status,
                },
                act,
                async (id) => {
                  await admissions.get(request)?.refund();
                  return replay({ tx, context: member, input, id });
                },
              );
            },
          );
        } else {
          body = await handler({
            context,
            input,
            client: clientNetwork(request.ip),
            idempotencyKey: keys.get(request),
            ...('inboundMail' in contract && contract.inboundMail === true
              ? { authorization: request.headers.authorization }
              : {}),
          });
        }
        reply.code(status);
        const rawTypes = contract.responses[status];
        if (isRawBody(rawTypes)) {
          const { type, body: bytes, headers } = body as RawReply;
          if (!(rawTypes.raw as readonly string[]).includes(type)) {
            throw new Error('A handler answered a content type its contract does not name.');
          }
          // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write -- the bytes of a stylesheet built from validated tokens or of a logo checked on upload, with nosniff and a CSP of default-src 'none'
          return reply
            .headers(headers ?? {})
            .type(withCharset(type))
            .send(bytes);
        }
        // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write -- JSON encoded through the contract schema; the API's CSP is default-src 'none'
        return hasBody ? reply.send(body) : reply.send();
      },
    });
  }
}
