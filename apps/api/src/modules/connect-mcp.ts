// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agent endpoint (ADR 0048, ADR 0056): one POST route for each funder
// that speaks the Model Context Protocol, and the two documents an agent
// reads to find out how to be authorised for it. connect's server code
// holds the protocol and the tokens; this file is the HTTP around them.
//
// The address names the funder, `/mcp/<slug>`, because approval is a page
// of that funder's console and an agent has to be told where it is before
// anyone has signed in. The documents are written from the slug alone, so
// they are the same for a funder that exists and one that does not.
//
// A request is an agent's and nothing else. It carries
// `Authorization: Bearer fca_...`, its cookies are never read, and one
// that names an `Origin` is refused, since only a browser sends one. The
// token says which member the agent acts for.
//
// A tool is a console read whose contract another module marked for it.
// Calling one sends that route a request inside this process, as the
// member, so the policy, the member's permissions and reach at that
// moment, row-level security, the route's own projection and its audit
// events all apply as they do in the console. Nothing here reads a table.
// The inner request is recognised by a key made for that one call, kept in
// memory and never sent anywhere, and the policy holds the session it
// carries to the one route the tool wraps. An agent's own token works here
// and on no other route.
//
// One tool is not a route: connect's drafting tool (issue #127). It saves
// a draft note, email or summary for the member the agent acts for, and
// nothing else. The draft waits for that member, who reads it and uses it
// or discards it in the console.
//
// Others propose a change (ADR 0082): one for each change route a contract
// marks for it. The call keeps what the agent asked for, for a person who
// may make that change to decide on, and never reaches the route's handler
// (connect-proposals.ts). No tool can award, reject, release or pay.

import { randomBytes } from 'node:crypto';

import { agentDraftInputSchema } from '@pixel-scientists/connect/contracts';
import {
  DRAFT_TOOL,
  MCP_VERSIONS,
  OVER_LIMIT,
  answerMcp,
  type AgentCaller,
  type McpTool,
  type ToolEntry,
  type ToolOutcome,
} from '@pixel-scientists/connect/server';
import { apiBasePath, toolName, toolReach, type RouteContract } from '@pixel-scientists/domain/api';
import { moduleReady, slugPattern, suiteName } from '@pixel-scientists/domain/platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import manifest from '../../package.json' with { type: 'json' };
import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import type { SessionRead } from '../context.ts';
import { ApiError } from '../problems.ts';
import type { Route } from '../routes/register.ts';
import { credentialKinds } from './connect-secrets.ts';
import { proposableRoutes, proposalInput } from './connect-proposals.ts';
import type { AgentEndpoint } from './types.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Marks the agent endpoint, for the auth guard: a bearer token, no cookie and no `Origin` (ADR 0056). */
    agentEndpoint?: true;
  }
}

/** A tool in the catalogue, with the route it wraps and what it takes. */
/** A tool that wraps a console read. */
export interface RouteTool extends ToolEntry {
  readonly kind: 'read';
  readonly contract: RouteContract;
  /** A JSON Schema for its arguments: the route's path and query parameters. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** The arguments that go in the path; every other one goes in the query. */
  readonly params: readonly string[];
}

/** The drafting tool: it writes a draft for the member and nothing else. */
export interface DraftingTool extends ToolEntry {
  readonly kind: 'draft';
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

/** A tool that keeps a change for a person to decide on (ADR 0082). */
export interface ProposingTool extends ToolEntry {
  readonly kind: 'propose';
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export type CatalogueTool = RouteTool | DraftingTool | ProposingTool;

const draftingTool: DraftingTool = {
  kind: 'draft',
  name: DRAFT_TOOL,
  title: 'Save a draft note, email or summary for the person you act for',
  module: 'connect',
  // It sends nothing out: it answers with the new draft's id alone.
  carries: 'internal',
  does: 'drafts',
  needs: [],
  inputSchema: z.toJSONSchema(agentDraftInputSchema, { io: 'input' }),
};

const PATH_PARAMETER = /:([A-Za-z][A-Za-z0-9_]*)/g;

interface ObjectSchema {
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

/** What a tool takes: the route's path parameters and query, as one flat object. */
function inputOf(contract: RouteContract): Pick<RouteTool, 'inputSchema' | 'params'> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const params: string[] = [];
  for (const part of ['params', 'query'] as const) {
    const schema = contract[part];
    if (schema === undefined) continue;
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as ObjectSchema;
    for (const [name, value] of Object.entries(json.properties ?? {})) {
      if (Object.hasOwn(properties, name)) {
        throw new Error(
          `${contract.method} ${contract.path} names ${name} in its path and its query, so no tool can wrap it.`,
        );
      }
      properties[name] = value;
      if (part === 'params') params.push(name);
    }
    required.push(...(json.required ?? []));
  }
  return {
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    params,
  };
}

/**
 * Every tool the routes offer, by name: one for each console read that a
 * contract marks with a tool name, and one for each change it lets an agent
 * propose. Two routes with one tool name stop
 * start-up.
 */
export function toolCatalogue(routes: readonly Route[]): readonly CatalogueTool[] {
  const reads = routes.flatMap(({ contract }): CatalogueTool[] => {
    // A tool still being built offers agents nothing either.
    if (!moduleReady(contract.module)) return [];
    const name = toolName(contract);
    const carries = toolReach(contract);
    if (name === null || carries === null) return [];
    return [
      {
        kind: 'read',
        name,
        title: contract.summary,
        module: contract.module,
        carries,
        does: 'reads',
        needs: contract.permission === null ? [] : [contract.permission],
        contract,
        ...inputOf(contract),
      },
    ];
  });
  const proposals = proposableRoutes(routes).map((change): ProposingTool => {
    const { name, title, module, carries, does, needs } = change.tool;
    return {
      kind: 'propose',
      name,
      title,
      module,
      carries,
      does,
      needs,
      inputSchema: z.toJSONSchema(proposalInput(change), {
        io: 'input',
        unrepresentable: 'any',
      }),
    };
  });
  const tools = [...reads, ...proposals, draftingTool];
  const seen = new Set<string>();
  for (const { name } of tools) {
    if (seen.has(name)) throw new Error(`The agent tool ${name} is defined twice.`);
    seen.add(name);
  }
  return tools.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

const describeRead = (tool: RouteTool): string =>
  `${tool.title}. Read only. It answers with what the person you act for may see, ` +
  (tool.carries === 'personal'
    ? 'and may include personal data.'
    : 'and carries no personal data.');

function describe(tool: CatalogueTool): string {
  if (tool.kind === 'read') return describeRead(tool);
  if (tool.kind === 'draft') {
    return (
      `${tool.title}. It changes no record and decides nothing: the draft waits for that person, ` +
      'who reads it and then uses it or discards it.'
    );
  }
  return (
    `Propose a change for a person to decide on: ${tool.title}. ` +
    'It changes nothing: a person who may make this change sees what the record says now and what ' +
    'it would say, and makes it or declines it. Send only the parts that should change, and why.'
  );
}

/** The path and query of the wrapped route for these arguments, or the argument that is missing. */
function addressOf(
  tool: RouteTool,
  args: Readonly<Record<string, unknown>>,
): { readonly url: string } | { readonly missing: string } {
  let missing: string | undefined;
  const path = tool.contract.path.replace(PATH_PARAMETER, (_match, name: string) => {
    const value = args[name];
    if (typeof value !== 'string' && typeof value !== 'number') {
      missing ??= name;
      return '';
    }
    return encodeURIComponent(String(value));
  });
  if (missing !== undefined) return { missing };
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(args)) {
    if (tool.params.includes(name) || value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      query.append(name, typeof item === 'object' ? JSON.stringify(item) : String(item));
    }
  }
  const text = query.toString();
  return { url: text === '' ? path : `${path}?${text}` };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_RECORD_IDS = 50;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The ids of the records an answer gave: its own, and those of the rows of any list directly in it. */
function recordIdsIn(body: unknown): string[] {
  if (!isObject(body)) return [];
  const rows = Object.values(body)
    .filter((value): value is unknown[] => Array.isArray(value))
    .flatMap((list) => list.filter(isObject));
  const ids = [body['id'], ...rows.map((row) => row['id'])].filter(
    (id): id is string => typeof id === 'string' && UUID.test(id),
  );
  return [...new Set(ids)].slice(0, MAX_RECORD_IDS);
}

function parsed(payload: string): unknown {
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
}

/** The answer to a tool call over its connection's limit (issue #128), in words a model can pass on. */
const overLimit = (perHour: number): ToolOutcome => ({
  status: OVER_LIMIT,
  body: {
    title: 'Too many tool calls',
    detail: `This connection may make ${String(perHour)} tool calls an hour, the limit an administrator set for this agent. Try again later, or ask them to raise it.`,
  },
});

/** The scheme of the key that carries one tool call to its route, inside this process. */
const HANDOFF = 'fch_';
const BEARER = 'Bearer ';

const refused = (): ApiError => new ApiError(401, undefined, { reason: 'bad_agent_token' });

/** The address a request came to, without the endpoint's own two segments: where the routes are. */
function baseOf(request: FastifyRequest): string {
  const path = request.originalUrl.split('?', 1)[0] ?? '';
  return path.replace(/\/mcp\/[^/]+\/?$/, '');
}

/**
 * The address of a funder's MCP endpoint, which is also who gives its
 * tokens (the issuer) and the one resource they are for.
 */
export const endpointFor = (consoleBase: string, funder: string): string =>
  `${consoleBase}${apiBasePath}/mcp/${funder}`;

/** The funder a request's address names. One that could not be a funder's slug is no address at all. */
function funderIn(request: FastifyRequest): string {
  const { funder } = request.params as { funder?: unknown };
  if (typeof funder !== 'string' || !slugPattern.test(funder)) throw new ApiError(404);
  return funder;
}

export interface AgentGateway {
  /** The session of a tool call's inner request, read from its key; null for any other request. */
  readonly readHandoff: (request: FastifyRequest) => Promise<SessionRead | null>;
  /** Registers the endpoint and its two documents on `scope`, whose prefix is the API's. */
  readonly register: (scope: FastifyInstance) => void;
  /** The routes it registers under that prefix, which have no contract. */
  readonly routes: readonly string[];
}

/** The urls, under the API's prefix, of the routes the gateway serves. */
export const agentGatewayRoutes = [
  'POST /mcp/:funder',
  // Answered 405: no stream is offered to a client that asks for one.
  'GET /mcp/:funder',
  'HEAD /mcp/:funder',
  'GET /mcp/:funder/.well-known/oauth-protected-resource',
  'HEAD /mcp/:funder/.well-known/oauth-protected-resource',
  'GET /mcp/:funder/.well-known/openid-configuration',
  'HEAD /mcp/:funder/.well-known/openid-configuration',
  'GET /mcp/:funder/.well-known/oauth-authorization-server',
  'HEAD /mcp/:funder/.well-known/oauth-authorization-server',
] as const;

/**
 * The gateway. `release` is the tag the image was built for, such as
 * v1.2.0: it is the version an agent is told, since the package's own
 * number is the same in every release.
 */
export function agentGateway(agents: AgentEndpoint, release?: string): AgentGateway {
  const server = { name: suiteName, version: release?.replace(/^v/, '') ?? manifest.version };
  const handoffs = new Map<string, SessionRead>();

  const readHandoff: AgentGateway['readHandoff'] = (request) => {
    const header = request.headers.authorization;
    if (header === undefined || !header.startsWith(`${BEARER}${HANDOFF}`)) {
      return Promise.resolve(null);
    }
    const key = header.slice(BEARER.length + HANDOFF.length);
    const read = handoffs.get(key);
    // A key carries one request.
    handoffs.delete(key);
    return read === undefined || request.method !== 'GET'
      ? Promise.reject(refused())
      : Promise.resolve(read);
  };

  /** Calls the route a tool wraps, as the member the caller acts for. */
  async function call(
    request: FastifyRequest,
    caller: AgentCaller,
    tool: RouteTool,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ToolOutcome> {
    const address = addressOf(tool, args);
    if ('missing' in address) {
      return {
        status: 400,
        body: { title: 'Bad request', detail: `Give a value for ${address.missing}.` },
      };
    }
    const key = randomBytes(32).toString('base64url');
    handoffs.set(key, {
      app: 'console',
      session: {
        userId: caller.userId,
        app: 'console',
        tenant: trustedTenantId(caller.tenantId),
        // The member signed in with MFA to approve the connection; a tool is never a step-up route.
        mfa: 'complete',
        recentAuthAt: null,
        email: () => Promise.reject(new Error("An agent's call reads no email address.")),
        agent: { connectionId: caller.connectionId, tool: tool.name, ceiling: caller.ceiling },
      },
    });
    try {
      const response = await request.server.inject({
        method: 'GET',
        url: `${baseOf(request)}${address.url}`,
        headers: {
          host: request.host,
          accept: 'application/json',
          authorization: `${BEARER}${HANDOFF}${key}`,
        },
      });
      return { status: response.statusCode, body: parsed(response.payload) };
    } finally {
      handoffs.delete(key);
    }
  }

  const use = (
    request: FastifyRequest,
    caller: AgentCaller,
    tool: CatalogueTool,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ToolOutcome> => {
    if (tool.kind === 'draft') return agents.saveDraft(caller, args);
    if (tool.kind === 'propose') return agents.propose(caller, tool.name, args, request.id);
    return call(request, caller, tool, args);
  };

  /** The refusal of a request with no token that counts here, which says where an agent learns how to be authorised (RFC 9728). */
  function unsigned(reply: FastifyReply, funder: string): ApiError {
    const metadata = `${endpointFor(agents.consoleBase, funder)}/.well-known/oauth-protected-resource`;
    void reply.header('WWW-Authenticate', `Bearer resource_metadata="${metadata}"`);
    return refused();
  }

  async function handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    // The guard refuses this too; the endpoint holds to it wherever it is mounted.
    if (request.headers.origin !== undefined) {
      throw new ApiError(403, undefined, { reason: 'origin' });
    }
    const funder = funderIn(request);
    const header = request.headers.authorization;
    const token = `${BEARER}${credentialKinds.access}`;
    const caller =
      header?.startsWith(token) === true
        ? await agents.readAccess(header.slice(BEARER.length))
        : null;
    // A token is for one funder's address, and counts at no other.
    if (caller?.funder !== funder) {
      throw unsigned(reply, funder);
    }
    const catalogue = new Map(agents.tools().map((tool) => [tool.name, tool]));
    const allowed = caller.tools.flatMap(({ name }) => {
      const tool = catalogue.get(name);
      return tool === undefined ? [] : [tool];
    });
    let made = 0;
    const tools: McpTool[] = allowed.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: describe(tool),
      inputSchema: tool.inputSchema,
      readOnly: tool.kind === 'read',
    }));
    const answer = await answerMcp(
      {
        headers: {
          'mcp-protocol-version': one(request.headers['mcp-protocol-version']),
          'mcp-method': one(request.headers['mcp-method']),
          'mcp-name': one(request.headers['mcp-name']),
        },
        body: request.body,
      },
      {
        server,
        tools,
        call: async (name, args) => {
          const tool = allowed.find((candidate) => candidate.name === name);
          if (tool === undefined) return { status: 404, body: null };
          // A request may hold several calls, and each one counts.
          const outcome =
            caller.callsInHour + made >= caller.callsPerHour
              ? overLimit(caller.callsPerHour)
              : await use(request, caller, tool, args);
          made += 1;
          await agents.recordCall(caller, {
            tool: name,
            status: outcome.status,
            recordIds: outcome.status === 200 ? recordIdsIn(outcome.body) : [],
            requestId: request.id,
          });
          return outcome;
        },
      },
    );
    void reply.status(answer.status).header('Cache-Control', 'no-store');
    if (answer.body === null) return reply.send();
    return reply.type('application/json').send(answer.body);
  }

  const scopes = (): string[] => [...agents.tools().map(({ name }) => name), 'personal'];
  // Both documents are written from the address alone: nothing is read, so
  // neither says whether a funder of that name exists.
  const resourceDocument = (request: FastifyRequest) => {
    const endpoint = endpointFor(agents.consoleBase, funderIn(request));
    return {
      resource: endpoint,
      resource_name: `${suiteName} agent access`,
      authorization_servers: [endpoint],
      bearer_methods_supported: ['header'],
      scopes_supported: scopes(),
    };
  };
  const issuerOf = (funder: string) => ({
    issuer: endpointFor(agents.consoleBase, funder),
    // Approval is a page of the funder's console, where the member is signed in with MFA.
    authorization_endpoint: `${agents.consoleBase}/${funder}/integrations/authorise`,
    token_endpoint: `${agents.consoleBase}${apiBasePath}/public/oauth/token`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // An agent is a public client, registered by an administrator, with no secret.
    token_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: scopes(),
    protocol_versions_supported: MCP_VERSIONS,
  });

  const issuerDocument = (request: FastifyRequest) => issuerOf(funderIn(request));

  return {
    readHandoff,
    routes: agentGatewayRoutes,
    register(scope) {
      // Two routes with one tool name stop start-up here.
      agents.tools();
      const hidden = { schema: { hide: true } };
      scope.route({
        method: 'POST',
        url: '/mcp/:funder',
        ...hidden,
        config: { agentEndpoint: true },
        handler: handle,
      });
      // A client of an earlier revision asks for a stream of the server's own messages once it
      // has connected. There is none, and the protocol's answer to that is 405, which it expects.
      // One that asks before it has a token is looking for where to sign in, and is told, as a
      // POST is. Nothing is read: the token itself is checked when it is used.
      scope.get('/mcp/:funder', hidden, (request, reply) => {
        if (request.headers.authorization === undefined) throw unsigned(reply, funderIn(request));
        return reply.status(405).header('Allow', 'POST').header('Cache-Control', 'no-store').send();
      });
      scope.get('/mcp/:funder/.well-known/oauth-protected-resource', hidden, resourceDocument);
      // An issuer with a path is looked for in more than one place (RFC 8414, OpenID Connect Discovery).
      scope.get('/mcp/:funder/.well-known/openid-configuration', hidden, issuerDocument);
      scope.get('/mcp/:funder/.well-known/oauth-authorization-server', hidden, issuerDocument);
    },
  };
}

const one = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;
