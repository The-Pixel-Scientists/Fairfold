// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agent endpoint (ADR 0048, ADR 0056): one POST route that speaks the
// Model Context Protocol, and the two documents an agent reads to find out
// how to be authorised for it. connect's server code holds the protocol
// and the tokens; this file is the HTTP around them.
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

import { randomBytes } from 'node:crypto';

import {
  MCP_VERSION,
  answerMcp,
  type AgentCaller,
  type McpTool,
  type ToolEntry,
  type ToolOutcome,
} from '@pixel-scientists/connect/server';
import { toolName, toolReach, type RouteContract } from '@pixel-scientists/domain/api';
import { suiteName } from '@pixel-scientists/domain/platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import manifest from '../../package.json' with { type: 'json' };
import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import type { SessionRead } from '../context.ts';
import { ApiError } from '../problems.ts';
import type { Route } from '../routes/register.ts';
import { credentialKinds } from './connect-secrets.ts';
import type { AgentEndpoint } from './types.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Marks the agent endpoint, for the auth guard: a bearer token, no cookie and no `Origin` (ADR 0056). */
    agentEndpoint?: true;
  }
}

/** A tool in the catalogue, with the route it wraps and what it takes. */
export interface CatalogueTool extends ToolEntry {
  readonly contract: RouteContract;
  /** A JSON Schema for its arguments: the route's path and query parameters. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** The arguments that go in the path; every other one goes in the query. */
  readonly params: readonly string[];
}

const PATH_PARAMETER = /:([A-Za-z][A-Za-z0-9_]*)/g;

interface ObjectSchema {
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

/** What a tool takes: the route's path parameters and query, as one flat object. */
function inputOf(contract: RouteContract): Pick<CatalogueTool, 'inputSchema' | 'params'> {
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
 * contract marks with a tool name. Two routes with one tool name stop
 * start-up.
 */
export function toolCatalogue(routes: readonly Route[]): readonly CatalogueTool[] {
  const tools = routes.flatMap(({ contract }): CatalogueTool[] => {
    const name = toolName(contract);
    const carries = toolReach(contract);
    if (name === null || carries === null) return [];
    return [
      {
        name,
        title: contract.summary,
        module: contract.module,
        carries,
        contract,
        ...inputOf(contract),
      },
    ];
  });
  const seen = new Set<string>();
  for (const { name } of tools) {
    if (seen.has(name)) throw new Error(`The agent tool ${name} is defined twice.`);
    seen.add(name);
  }
  return tools.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

const describe = (tool: CatalogueTool): string =>
  `${tool.title}. Read only. It answers with what the person you act for may see, ` +
  (tool.carries === 'personal'
    ? 'and may include personal data.'
    : 'and carries no personal data.');

/** The path and query of the wrapped route for these arguments, or the argument that is missing. */
function addressOf(
  tool: CatalogueTool,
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

/** The scheme of the key that carries one tool call to its route, inside this process. */
const HANDOFF = 'fch_';
const BEARER = 'Bearer ';

const refused = (): ApiError => new ApiError(401, undefined, { reason: 'bad_agent_token' });

/** The address a request came to, without the endpoint's own last segment: where the routes are. */
function baseOf(request: FastifyRequest): string {
  const path = request.originalUrl.split('?', 1)[0] ?? '';
  return path.replace(/\/mcp\/?$/, '');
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
  'POST /mcp',
  'GET /.well-known/oauth-protected-resource',
  'HEAD /.well-known/oauth-protected-resource',
  'GET /.well-known/openid-configuration',
  'HEAD /.well-known/openid-configuration',
  'GET /.well-known/oauth-authorization-server',
  'HEAD /.well-known/oauth-authorization-server',
] as const;

export function agentGateway(agents: AgentEndpoint, apiBasePath: string): AgentGateway {
  const issuer = `${agents.consoleBase}${apiBasePath}`;
  const resource = `${issuer}/mcp`;
  const metadata = `${issuer}/.well-known/oauth-protected-resource`;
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
    tool: CatalogueTool,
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

  async function handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    // The guard refuses this too; the endpoint holds to it wherever it is mounted.
    if (request.headers.origin !== undefined) {
      throw new ApiError(403, undefined, { reason: 'origin' });
    }
    const header = request.headers.authorization;
    const token = `${BEARER}${credentialKinds.access}`;
    const caller =
      header?.startsWith(token) === true
        ? await agents.readAccess(header.slice(BEARER.length))
        : null;
    if (caller === null) {
      // Where an agent learns how to be authorised (RFC 9728).
      void reply.header('WWW-Authenticate', `Bearer resource_metadata="${metadata}"`);
      throw refused();
    }
    const catalogue = new Map(agents.tools().map((tool) => [tool.name, tool]));
    const allowed = caller.tools.flatMap(({ name }) => {
      const tool = catalogue.get(name);
      return tool === undefined ? [] : [tool];
    });
    const tools: McpTool[] = allowed.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: describe(tool),
      inputSchema: tool.inputSchema,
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
        server: { name: suiteName, version: manifest.version },
        tools,
        call: async (name, args) => {
          const tool = allowed.find((candidate) => candidate.name === name);
          if (tool === undefined) return { status: 404, body: null };
          const outcome = await call(request, caller, tool, args);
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
  const resourceDocument = () => ({
    resource,
    resource_name: `${suiteName} agent access`,
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: scopes(),
  });
  const issuerDocument = () => ({
    issuer,
    // Approval is a page of the console, where the member is signed in with MFA.
    authorization_endpoint: `${agents.consoleBase}/integrations/authorise`,
    token_endpoint: `${issuer}/public/oauth/token`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // An agent is a public client, registered by an administrator, with no secret.
    token_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: scopes(),
    protocol_versions_supported: [MCP_VERSION],
  });

  return {
    readHandoff,
    routes: agentGatewayRoutes,
    register(scope) {
      // Two routes with one tool name stop start-up here.
      agents.tools();
      const hidden = { schema: { hide: true } };
      scope.route({
        method: 'POST',
        url: '/mcp',
        ...hidden,
        config: { agentEndpoint: true },
        handler: handle,
      });
      scope.get('/.well-known/oauth-protected-resource', hidden, resourceDocument);
      // An issuer with a path is looked for in more than one place (RFC 8414, OpenID Connect Discovery).
      scope.get('/.well-known/openid-configuration', hidden, issuerDocument);
      scope.get('/.well-known/oauth-authorization-server', hidden, issuerDocument);
    },
  };
}

const one = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;
