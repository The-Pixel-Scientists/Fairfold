// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Route contracts (ADR 0004). Every API route is a plain object defined
// here or in a module's contracts: what it accepts, what it answers, and who
// may call it. The API registers routes from them, the policy module enforces
// their permission and scope, and the apps call them with call().
//
// defineRoute() refuses a contract that breaks the path rules below, the
// access rules (access-rules.ts) or the schema rules (schema-rules.ts), when
// the module defining it loads. Contract tests run checkRoute() over every
// route. The API's image runs them once, when it is built (routes-checked.ts).

import { z } from 'zod';

import { fileTypes } from '../files/types.ts';
import {
  clientGrantable,
  clientReadFor,
  decides,
  permissions,
  type Permission,
  type RestrictableRecord,
  type ScopeRule,
} from '../platform/access.ts';
import { moduleIds, type ModuleId } from '../platform/modules.ts';
import { accessProblems, CHANGE_METHODS, type AuthSession } from './access-rules.ts';
import { isObject, keysOf, list, schemaNodes, toJsonSchema } from './json-schema.ts';
import { ROUTES_CHECKED } from './routes-checked.ts';
import {
  exportContentTypes,
  isRawBody,
  paramProblems,
  rawBodyProblems,
  rawContentTypes,
  rawUploadProblems,
  requestProblems,
  responseProblems,
  type RawUploadBody,
  type RequestBody,
  type ResponseBody,
} from './schema-rules.ts';

/** Who calls a route. Paths start with it: `/console/…`, `/portal/…`, `/public/…`, `/auth/…`. */
export const audiences = ['console', 'portal', 'public', 'auth'] as const;

export type Audience = (typeof audiences)[number];

export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type Method = (typeof methods)[number];

/** The request header an idempotent route's key travels in (ADR 0028); never a body, query or path value. */
export const idempotencyKeyHeader = 'Idempotency-Key';

/**
 * A version 4 or 7 uuid in its 36-character form, in either case, compared
 * in lower case. Stricter than z.uuid(), which takes every version and the
 * nil and max uuids.
 */
export const idempotencyKeySchema = z
  .stringFormat(
    'uuid',
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[47][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/,
  )
  .toLowerCase();

/**
 * An idempotent route's request headers, for its schema and the OpenAPI
 * document: the key, required. A request carries other headers too; parsing
 * keeps only the key, the one header this schema declares.
 */
export const idempotencyHeadersSchema = z.object({
  [idempotencyKeyHeader.toLowerCase()]: idempotencyKeySchema,
});

/**
 * The request header that says when the copy a person is editing was last
 * changed (ADR 0089): the `updatedAt` its form was opened with.
 */
export const openedAtHeader = 'Opened-At';

/**
 * A save's own id, new each time, and the ids of earlier saves from the same
 * copy that had no answer. An answer can be lost after the save went in. If
 * the record was last changed by one of those, nobody else has changed it, and
 * the save is not refused (#1225).
 */
export const saveIdHeader = 'Save-Id';
export const unansweredSavesHeader = 'Unanswered-Saves';

/** The most unanswered saves one request names: the latest. */
export const MAX_UNANSWERED_SAVES = 10;

const unansweredSaves = new RegExp(
  `^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,${String(MAX_UNANSWERED_SAVES - 1)}}$`,
);

/** The headers as a route that refuses a stale save takes them. Left out, the last save wins. */
export const openedAtHeadersSchema = z.object({
  [openedAtHeader.toLowerCase()]: z.iso.datetime().optional().meta({
    description:
      'The updatedAt of the copy being changed. If the record has changed since, the answer is 409 and nothing is saved.',
  }),
  [saveIdHeader.toLowerCase()]: idempotencyKeySchema.optional().meta({
    description: 'A new uuid for this save, to name it by if its answer never arrives.',
  }),
  [unansweredSavesHeader.toLowerCase()]: z.string().regex(unansweredSaves).optional().meta({
    description:
      'The Save-Id of each earlier save from this copy that had no answer, with commas between. If the last change was one of them, this save is not refused.',
  }),
});

interface RouteBase {
  readonly method: Method;
  /** Lower case segments, with `:name` for each path parameter. */
  readonly path: string;
  readonly module: ModuleId;
  /** One line for the OpenAPI document. */
  readonly summary: string;
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  /**
   * JSON, or `{ raw: ['application/octet-stream'], maxBytes }` for a file's
   * bytes on a console or portal `POST` route, with the file's name in the
   * `File-Name` header (ADR 0047).
   */
  readonly body?: RequestBody;
  /**
   * Success responses by status; `null` means no body, and `{ raw: [...] }` a
   * body that is not JSON, in the content types named. Errors are always
   * problem details.
   */
  readonly responses: Readonly<Record<number, ResponseBody>>;
  /**
   * On a POST: a repeat with the same `Idempotency-Key` answers the first
   * result instead of acting again (ADR 0028). Required on a POST that
   * answers 201, except on an auth route, which never has it.
   */
  readonly idempotent?: true;
  /**
   * On a PUT or PATCH of one record: a save whose `Opened-At` is not when the
   * record last changed is refused, so nobody writes over a colleague's words
   * without being told (ADR 0089). On a POST that approves one record, so
   * nobody puts their name to words they have not read.
   */
  readonly refusesStale?: true;
}

/** A signed-in route: a permission held in the active tenant, and the records it may reach. */
export interface MemberRoute extends RouteBase {
  readonly audience: 'console' | 'portal';
  readonly permission: Permission;
  readonly scope: ScopeRule;
  /** The restrictable record the route reaches, required with a reach rule (ADR 0037). */
  readonly record?: RestrictableRecord;
  /** Needs re-authentication in the last 5 minutes (ADR 0010); required for changes under a step-up permission. */
  readonly stepUp?: boolean;
  /**
   * What the route lets in from outside the product (ADR 0044, ADR 0048,
   * ADR 0055, ADR 0066). Left out, as on almost every route, no API client
   * and no agent tool reaches it. Only a console route whose permission is
   * outside the rule-9 set and needs no step-up may set it: a `GET`, or a
   * `POST`, `PUT` or `PATCH` an API client may make under a permission
   * marked for changes, or a `POST` that only looks something up. access-rules.ts refuses the rest.
   */
  readonly outside?: Outside;
  /**
   * An agent may propose this change for a person to decide on (ADR 0082).
   * Left out, as on almost every route, no agent can. Only a console change
   * whose permission is outside the rule-9 set, that needs no step-up and
   * reaches no restrictable record may set it; access-rules.ts refuses the
   * rest. The agent never calls the route: a person's yes does.
   */
  readonly proposes?: Proposes;
}

/** The most sensitive data a route may carry to or from an API client or an agent (rule 5). */
export const outsideCeilings = ['internal', 'personal'] as const;

export type OutsideCeiling = (typeof outsideCeilings)[number];

export interface Outside {
  /**
   * The highest classification among the response's fields, and for a change
   * the request's too, judged with the contract in review. A caller whose own ceiling is lower is refused the
   * whole route. Special category data never leaves this way, so there is
   * no mark for it.
   */
  readonly carries: OutsideCeiling;
  /**
   * An agent tool may wrap the route (ADR 0048, control 3), under this name:
   * lower case words joined by `_`, said after the module's own name, so
   * `list_submissions` in grants is the tool `grants_list_submissions`. An
   * API client needs no mark beyond `outside`.
   */
  readonly tool?: string;
  /**
   * On a `POST`: it looks something up and changes nothing, with what it
   * looks for in its body because a search term never stands in a URL. An
   * API client calls it as a read.
   */
  readonly reads?: true;
}

/** What an agent may propose through a change route, and how a person reads it (ADR 0082). */
export interface Proposes {
  /** The highest classification among what the agent sends and the person is shown. */
  readonly carries: OutsideCeiling;
  /**
   * The tool's own part of its name, said after the module's name and
   * `propose`: `organisation_details` in party is the tool
   * `party_propose_organisation_details`.
   */
  readonly tool: string;
  /** What it proposes, as the person who decides reads it, such as "Change an organisation's details". */
  readonly title: string;
  /** What the agent sends beside the path's parameters: only the parts it would change. */
  readonly change: z.ZodObject;
  /** Each part of the record the change may touch, by the name its reader gives it, in reading order. */
  readonly fields: Readonly<Record<string, string>>;
}

interface AuthRoute extends RouteBase {
  readonly audience: 'auth';
  readonly module: 'platform';
  readonly permission: null;
  readonly scope: null;
  readonly session: AuthSession;
  /** Needs re-authentication in the last 5 minutes (ADR 0010); only with a complete session. */
  readonly stepUp?: boolean;
  /**
   * One of the ends of an SSO sign-in (ADR 0010), the only routes that
   * answer a redirect: `303` with no body, to a `Location` the server sets,
   * never from a request value. `saml_acs` is the SAML ACS POST, which takes
   * a form body of `SAMLResponse` and `RelayState` and is the one route
   * exempt from the Origin check.
   */
  readonly ssoCompletion?: SsoCompletion;
}

interface PublicRoute extends RouteBase {
  readonly audience: 'public';
  readonly permission: null;
  readonly scope: null;
  /**
   * A one-click unsubscribe (RFC 8058): the POST a mail client sends to a
   * message's `List-Unsubscribe` link, whose body is exactly
   * `List-Unsubscribe=One-Click` (oneClickUnsubscribeBodySchema) as a form.
   * The one public route exempt from the Origin check, as the SAML ACS is
   * among auth routes.
   */
  readonly oneClickUnsubscribe?: true;
  /**
   * The token route of an API client (ADR 0044, ADR 0055): the OAuth
   * client credentials grant, whose body is exactly clientTokenBodySchema
   * as a urlencoded form. A server sends it with no `Origin`, so the
   * route is exempt from the Origin check; the client's secret is its only
   * authority.
   */
  readonly clientToken?: true;
  /**
   * The route a funder's mail relay posts a logged email to (ADR 0062): the
   * relay's secret is its only authority, sent as a bearer token, and a
   * server sends it with no `Origin`, so the route is exempt from the Origin
   * check. Its body is exactly inboundMailBodySchema, and it answers 202
   * with no body whatever became of the message.
   */
  readonly inboundMail?: true;
}

export type RouteContract = MemberRoute | AuthRoute | PublicRoute;

export const ssoCompletions = ['oidc_callback', 'saml_acs', 'saml_completion'] as const;

export type SsoCompletion = (typeof ssoCompletions)[number];

/** The one body a one-click unsubscribe takes, and only such a route takes it. */
export const oneClickUnsubscribeBodySchema = z.strictObject({
  'List-Unsubscribe': z.literal('One-Click'),
});

/**
 * The bodies the token route takes, and only that route takes them, by
 * `grant_type`. The names are OAuth's, not ours.
 *
 * - `client_credentials` (RFC 6749, section 4.4, with the credentials in
 *   the body): an API client's id and secret.
 * - `authorization_code` (OAuth 2.1, with PKCE): the code a member's
 *   approval gave an agent, with the verifier of its S256 challenge.
 * - `refresh_token`: an agent's refresh token, which is used once.
 *
 * `resource` (RFC 8707) names the server a token is for. This server gives
 * tokens for itself alone, so it is checked and otherwise unused.
 */
export const clientTokenBodySchema = z.discriminatedUnion('grant_type', [
  z.strictObject({
    grant_type: z.literal('client_credentials'),
    client_id: z.uuid(),
    client_secret: z.string().min(1).max(200),
  }),
  z.strictObject({
    grant_type: z.literal('authorization_code'),
    code: z.string().min(1).max(200),
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    client_id: z.uuid(),
    redirect_uri: z.string().min(1).max(400),
    resource: z.string().max(400).optional(),
  }),
  z.strictObject({
    grant_type: z.literal('refresh_token'),
    refresh_token: z.string().min(1).max(200),
    client_id: z.uuid(),
    resource: z.string().max(400).optional(),
    scope: z.string().max(5200).optional(),
  }),
]);

export type ClientTokenBody = z.infer<typeof clientTokenBodySchema>;

/**
 * What the token route answers (RFC 6749, section 5.1). The names are
 * OAuth's. Only an agent's grant carries a refresh token and a scope.
 */
export const clientTokenSchema = z.object({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
  /** Seconds until the token stops working. */
  expires_in: z.int().positive(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

export type ClientToken = z.infer<typeof clientTokenSchema>;

/** The largest raw message the inbound mail route takes: 15 MiB, base64 in the body (ADR 0062). */
export const INBOUND_MAIL_MAX_BYTES = 15 * 1024 * 1024;

/**
 * What a mail relay posts (ADR 0062): the address the message was sent to,
 * which names the funder, and the message as it arrived (RFC 5322), in
 * base64.
 */
export const inboundMailBodySchema = z.strictObject({
  recipient: z.string().min(3).max(320),
  message: z
    .base64()
    .min(4)
    .max(Math.ceil(INBOUND_MAIL_MAX_BYTES / 3) * 4),
});

export type InboundMailBody = z.infer<typeof inboundMailBodySchema>;

/** The SAML ACS form fields, sorted: the IdP's response and our own opaque value. */
const SAML_FORM = 'RelayState,SAMLResponse';

/** A route whose body is JSON or none, and whose every response is JSON or empty: the only kind call() takes. */
export type JsonRouteContract = RouteContract & {
  readonly body?: z.ZodType;
  readonly responses: Readonly<Record<number, z.ZodType | null>>;
};

/** A route that takes a file's bytes and answers JSON: the only kind upload() takes. */
export type UploadRouteContract = RouteContract & {
  readonly body: RawUploadBody;
  readonly responses: Readonly<Record<number, z.ZodType | null>>;
};

const LITERAL_SEGMENT = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/;
const PARAM_SEGMENT = /^:[a-z][A-Za-z0-9]*$/;

/** Everything wrong with a route contract, as sentences. Empty when it keeps every rule. */
export function checkRoute(route: RouteContract): string[] {
  const problems: string[] = [];
  const [root, audience, ...rest] = route.path.split('/');
  if (!audiences.includes(route.audience)) problems.push(`Unknown audience ${route.audience}.`);
  if (root !== '' || audience !== route.audience || rest.length === 0) {
    problems.push(`The path must start with /${route.audience}/.`);
  }
  for (const segment of rest) {
    if (!LITERAL_SEGMENT.test(segment) && !PARAM_SEGMENT.test(segment)) {
      problems.push(`The path segment "${segment}" is not lower case, nor a :parameter.`);
    }
  }
  if (!methods.includes(route.method)) problems.push(`Unknown method ${route.method}.`);
  if (!moduleIds.includes(route.module)) problems.push(`Unknown module ${route.module}.`);
  if (route.summary.trim() === '') problems.push('The route needs a summary.');
  if ((route.method === 'GET' || route.method === 'DELETE') && route.body !== undefined) {
    problems.push(`A ${route.method} route takes no body.`);
  }
  problems.push(
    ...accessProblems(route),
    ...markerProblems(route),
    ...redirectProblems(route),
    ...oneClickProblems(route),
    ...clientTokenProblems(route),
    ...inboundMailProblems(route),
  );

  const pathParams = rest.filter((segment) => segment.startsWith(':')).map((s) => s.slice(1));
  problems.push(...paramProblems(pathParams, route.params));
  for (const part of ['params', 'query'] as const) {
    const schema = route[part];
    if (schema !== undefined) {
      problems.push(...requestProblems(route.path, part, schema), ...keyNameProblems(part, schema));
    }
  }
  const proposed = 'proposes' in route ? route.proposes?.change : undefined;
  if (proposed instanceof z.ZodType) {
    problems.push(
      ...requestProblems(route.path, 'body', proposed),
      ...keyNameProblems('body', proposed),
    );
  }
  const { body } = route;
  if (isRawBody(body)) {
    problems.push(...rawUploadProblems(body));
    if (Object.hasOwn(route, 'outside')) problems.push('A raw upload is never marked outside.');
    if (route.method !== 'POST' || !isMember(route.audience)) {
      problems.push('Only a console or portal POST route takes a raw upload body.');
    }
  } else if (body !== undefined && !isOneClickBody(route) && !isClientTokenRoute(route)) {
    // The one-click body's key is RFC 8058's and the token body's are OAuth's, not plain names;
    // oneClickProblems() and clientTokenProblems() check them.
    problems.push(...requestProblems(route.path, 'body', body), ...keyNameProblems('body', body));
  }

  const responses = Object.entries(route.responses);
  if (responses.length === 0) problems.push('The route needs at least one success response.');
  for (const [status, body] of responses) {
    // A redirect is checked by redirectProblems(); anywhere else it is refused below.
    if (status === '303' && Object.hasOwn(route, 'ssoCompletion')) continue;
    // The token answer's names are OAuth's; clientTokenProblems() checks it is exactly that.
    if (isClientTokenRoute(route) && body === clientTokenSchema) continue;
    if (!isRawBody(body)) {
      problems.push(...responseProblems(status, body));
      continue;
    }
    const allowed = rawResponseTypes(route);
    if (allowed === null)
      problems.push('Only a public, console or portal GET route answers a raw body.');
    else problems.push(...rawBodyProblems(status, body, allowed));
  }
  return problems;
}

function markerProblems(route: RouteContract): string[] {
  const { idempotent, refusesStale } = route as { idempotent?: unknown; refusesStale?: unknown };
  const problems: string[] = [];
  if (refusesStale !== undefined) {
    if (refusesStale !== true) problems.push('refusesStale is true or left out.');
    const changes =
      route.method === 'PUT' ||
      route.method === 'PATCH' ||
      (route.method === 'POST' && !Object.hasOwn(route.responses, 201));
    if (!changes || !isMember(route.audience)) {
      problems.push('Only a console or portal route that changes one record refuses a stale save.');
    }
  }
  const creates = route.method === 'POST' && Object.hasOwn(route.responses, 201);
  if (creates && route.audience !== 'auth' && idempotent !== true) {
    problems.push('A POST that creates must be idempotent.');
  }
  if (idempotent === undefined) return problems;
  if (idempotent !== true) problems.push('idempotent is true or left out.');
  if (route.method !== 'POST') problems.push('Only a POST route is idempotent.');
  if (route.audience === 'auth') problems.push('An auth route is never idempotent.');
  return problems;
}

/** An SSO completion answers a bare 303 and nothing else, with no session, and only the ACS takes a body. */
function redirectProblems(route: RouteContract): string[] {
  if (!Object.hasOwn(route, 'ssoCompletion')) return [];
  const { audience, ssoCompletion, session } = route as {
    audience: unknown;
    ssoCompletion: unknown;
    session?: unknown;
  };
  const problems: string[] = [];
  if (audience !== 'auth' || !ssoCompletions.some((value) => value === ssoCompletion)) {
    problems.push(`Only an auth route is an SSO completion: ${ssoCompletions.join(', ')}.`);
  }
  if (session !== 'none') problems.push('An SSO completion needs no session.');
  if (Object.keys(route.responses).join() !== '303' || route.responses[303] !== null) {
    problems.push('An SSO completion answers 303 with no body, and nothing else.');
  }
  const acs = ssoCompletion === 'saml_acs';
  if (route.method !== (acs ? 'POST' : 'GET')) {
    problems.push(`The ${String(ssoCompletion)} route is a ${acs ? 'POST' : 'GET'}.`);
  }
  if (acs && formFields(route.body) !== SAML_FORM) {
    problems.push('The SAML ACS body is a form of SAMLResponse and RelayState, both text.');
  }
  return problems;
}

function isOneClickBody(route: RouteContract): boolean {
  return (
    Object.hasOwn(route, 'oneClickUnsubscribe') && route.body === oneClickUnsubscribeBodySchema
  );
}

/** A one-click unsubscribe is a public POST taking exactly its form body, with no idempotency key. */
function oneClickProblems(route: RouteContract): string[] {
  if (!Object.hasOwn(route, 'oneClickUnsubscribe')) return [];
  const { oneClickUnsubscribe, idempotent } = route as {
    oneClickUnsubscribe: unknown;
    idempotent?: unknown;
  };
  const problems: string[] = [];
  if (oneClickUnsubscribe !== true) problems.push('oneClickUnsubscribe is true or left out.');
  if (route.audience !== 'public' || route.method !== 'POST') {
    problems.push('Only a public POST route is a one-click unsubscribe.');
  }
  if (route.body !== oneClickUnsubscribeBodySchema) {
    problems.push(
      'A one-click unsubscribe takes exactly the form body List-Unsubscribe=One-Click.',
    );
  }
  if (idempotent !== undefined) {
    problems.push('A one-click unsubscribe is never idempotent: a mail client sends no key.');
  }
  return problems;
}

function isClientTokenRoute(route: RouteContract): boolean {
  return Object.hasOwn(route, 'clientToken') && route.body === clientTokenBodySchema;
}

/** The client token route is a public POST taking exactly the OAuth form and answering exactly the token. */
function clientTokenProblems(route: RouteContract): string[] {
  if (!Object.hasOwn(route, 'clientToken')) return [];
  const { clientToken, idempotent } = route as { clientToken: unknown; idempotent?: unknown };
  const problems: string[] = [];
  if (clientToken !== true) problems.push('clientToken is true or left out.');
  if (route.audience !== 'public' || route.method !== 'POST') {
    problems.push('Only a public POST route is the client token route.');
  }
  if (route.body !== clientTokenBodySchema) {
    problems.push('The client token route takes exactly the client credentials form.');
  }
  if (Object.keys(route.responses).join() !== '200' || route.responses[200] !== clientTokenSchema) {
    problems.push('The client token route answers 200 with the token, and nothing else.');
  }
  if (idempotent !== undefined) {
    problems.push('The client token route is never idempotent: every call makes a new token.');
  }
  return problems;
}

/** The inbound mail route is a public POST taking exactly its body and answering 202 with none. */
function inboundMailProblems(route: RouteContract): string[] {
  if (!Object.hasOwn(route, 'inboundMail')) return [];
  const { inboundMail, idempotent } = route as { inboundMail: unknown; idempotent?: unknown };
  const problems: string[] = [];
  if (inboundMail !== true) problems.push('inboundMail is true or left out.');
  if (route.audience !== 'public' || route.method !== 'POST') {
    problems.push('Only a public POST route is the inbound mail route.');
  }
  if (route.body !== inboundMailBodySchema) {
    problems.push('The inbound mail route takes exactly inboundMailBodySchema.');
  }
  if (Object.keys(route.responses).join() !== '202' || route.responses[202] !== null) {
    problems.push('The inbound mail route answers 202 with no body, and nothing else.');
  }
  if (idempotent !== undefined) {
    problems.push('The inbound mail route is never idempotent: a relay sends no key.');
  }
  return problems;
}

/** A body's fields, sorted, when every one is required text; otherwise null. */
function formFields(body: RouteContract['body']): string | null {
  const root = body === undefined || isRawBody(body) ? undefined : toJsonSchema(body, 'input');
  const properties = root?.['properties'];
  if (root === undefined || !isObject(properties)) return null;
  const names = Object.keys(properties).sort();
  const text = Object.values(properties).every(
    (node) => isObject(node) && node['type'] === 'string',
  );
  const required = list(root['required']);
  return text && names.every((name) => required.includes(name)) ? names.join() : null;
}

/** The idempotency key travels in its header, never in a request schema, in any spelling. */
function keyNameProblems(part: 'params' | 'query' | 'body', schema: z.ZodType): string[] {
  const problems = new Set<string>();
  for (const io of ['input', 'output'] as const) {
    const root = toJsonSchema(schema, io);
    for (const node of root === undefined ? [] : schemaNodes(root)) {
      for (const key of keysOf(node)) {
        if (key.toLowerCase().replace(/[-_]/g, '').includes('idempotencykey')) {
          problems.add(
            `${part} names "${key}"; the key travels in the ${idempotencyKeyHeader} header.`,
          );
        }
      }
    }
  }
  return [...problems];
}

function isMember(audience: Audience): boolean {
  return audience === 'console' || audience === 'portal';
}

/**
 * The content types a route may answer raw, or null if it may not: a GET
 * route only, a stylesheet, an image or a calendar for the public, a stored file's type
 * for the console and portal (ADR 0047), and an export's for the console
 * (S10-01). Never on auth routes.
 */
function rawResponseTypes(route: RouteContract): readonly string[] | null {
  if (route.method !== 'GET') return null;
  if (route.audience === 'public') return rawContentTypes;
  if (route.audience === 'console') return [...fileTypes, ...exportContentTypes];
  return route.audience === 'portal' ? fileTypes : null;
}

/**
 * What a route carries outside, if an API client holding its permission may
 * call it (ADR 0044, ADR 0055, ADR 0066): a console read marked `outside`,
 * a `POST` that only looks something up, or a change marked so under a permission for changes, that the catalogue
 * lets a client hold. Null for every other route.
 */
export function clientReach(route: RouteContract): OutsideCeiling | null {
  if (route.audience !== 'console' || route.outside === undefined) return null;
  if (!clientGrantable(route.permission)) return null;
  const allowed =
    route.method === 'GET' ||
    (route.method === 'POST' && route.outside.reads === true) ||
    (CHANGE_METHODS.includes(route.method) && clientReadFor(route.permission) !== null);
  return allowed ? route.outside.carries : null;
}

/**
 * Whether an API client creates or changes a record through the route (ADR
 * 0066). Every such request carries an `Idempotency-Key`, whichever method
 * it uses.
 */
export function clientChange(route: RouteContract): boolean {
  if (route.method === 'GET' || clientReach(route) === null) return false;
  return !('outside' in route && route.outside?.reads === true);
}

/** What a route carries outside, if an agent tool may wrap it (ADR 0048, control 3); null otherwise. */
export function toolReach(route: RouteContract): OutsideCeiling | null {
  if (route.audience !== 'console' || route.method !== 'GET') return null;
  if (route.outside?.tool === undefined || decides(route.permission)) return null;
  if (route.stepUp === true || 'stepUp' in permissions[route.permission]) return null;
  return route.outside.carries;
}

/** The name of the agent tool that wraps a route, such as `grants_list_submissions`; null when no tool may. */
export function toolName(route: RouteContract): string | null {
  if (toolReach(route) === null || !('outside' in route)) return null;
  return `${route.module}_${route.outside?.tool ?? ''}`;
}

/** What an agent may propose through a route, if it may at all (ADR 0082); null for every other route. */
export function proposalOf(route: RouteContract): Proposes | null {
  if (route.audience !== 'console' || route.method === 'GET' || route.proposes === undefined) {
    return null;
  }
  if (decides(route.permission) || route.record !== undefined) return null;
  if (route.stepUp === true || 'stepUp' in permissions[route.permission]) return null;
  return route.proposes;
}

/** What checkRoute() finds, or nothing in a build whose routes all passed it (routes-checked.ts). */
export function uncheckedProblems(route: RouteContract): string[] {
  return ROUTES_CHECKED ? [] : checkRoute(route);
}

/** The name of the agent tool that proposes a route's change; null when none may. */
export function proposalName(route: RouteContract): string | null {
  const proposes = proposalOf(route);
  return proposes === null ? null : `${route.module}_propose_${proposes.tool}`;
}

export function defineRoute<const C extends RouteContract>(route: C): C {
  const problems = uncheckedProblems(route);
  if (problems.length > 0) {
    throw new Error(
      `${route.method} ${route.path} breaks the route rules:\n- ${problems.join('\n- ')}`,
    );
  }
  return route;
}
