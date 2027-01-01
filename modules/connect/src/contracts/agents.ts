// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agent access through MCP (ADR 0048, ADR 0056): what the console sends and
// reads to switch it on, choose the tools, register the agents the tenant
// allows, and let a member connect one. The MCP endpoint itself speaks
// JSON-RPC and has no contract here.
//
// A tool is named by the server's catalogue, from the routes other modules
// mark as wrappable. A connection is one member's grant to one registered
// agent, of the tools named and no more. Nothing here carries a code, a
// token or a value from a record.

import { idSchema } from '@pixel-scientists/domain';
import { outsideCeilings } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { connectMessages, says } from './messages.ts';
import { line, listedOnce, timestampSchema } from './schemas.ts';

/** The most agents a tenant registers. */
export const MAX_AGENT_CLIENTS = 20;
/** The most return addresses one agent has. */
export const MAX_REDIRECT_URIS = 5;
/** The most tools one connection is granted. */
export const MAX_CONNECTION_TOOLS = 50;
/** How long a connection lasts before its member approves it again (ADR 0048, control 2). */
export const CONNECTION_DAYS = 90;
/** How long a connection may go unused. A refresh token lasts this long. */
export const CONNECTION_IDLE_DAYS = 30;
/** The most tool calls an hour an administrator may let each connection of one agent make. */
export const MAX_AGENT_CALLS_PER_HOUR = 2000;
/** A new agent's limit for each connection: a busy morning's work for one person. */
export const DEFAULT_AGENT_CALLS_PER_HOUR = 200;
/** How long an agent's access token works, in seconds. */
export const AGENT_TOKEN_SECONDS = 900;

const MAX_REDIRECT_URI_LENGTH = 400;
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];

/** Why a connection ended. */
export const revokeReasons = [
  'by_member',
  'by_administrator',
  'access_lost',
  'token_reused',
  'code_reused',
  'client_removed',
] as const;

export type RevokeReason = (typeof revokeReasons)[number];

/** A tool's whole name, such as `grants_list_submissions`. */
export const toolNameSchema = z.string().regex(/^[a-z][a-z0-9_]{2,99}$/);

/**
 * Whether an address may be a registered agent's return address: https, or
 * http on this computer's own loopback for an agent that runs there, with
 * no user name, password or fragment.
 */
export function isRedirectUri(value: string): boolean {
  if (value.length > MAX_REDIRECT_URI_LENGTH || /[\s\\]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname);
  return (
    (url.protocol === 'https:' || loopback) &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    !value.includes('#')
  );
}

/**
 * Whether the address a request names is one of a client's registered
 * ones. An https address must match exactly. A loopback address matches
 * whatever its port, since an agent on a member's own computer listens on
 * whichever port is free (RFC 8252, section 7.3).
 */
export function redirectUriMatches(registered: readonly string[], asked: string): boolean {
  if (!isRedirectUri(asked)) return false;
  if (registered.includes(asked)) return true;
  const url = new URL(asked);
  if (url.protocol !== 'http:') return false;
  const withoutPort = (value: string): string | null => {
    const other = new URL(value);
    if (other.protocol !== 'http:' || other.hostname !== url.hostname) return null;
    other.port = '';
    return other.href;
  };
  const wanted = withoutPort(asked);
  return registered.some((value) => isRedirectUri(value) && withoutPort(value) === wanted);
}

const redirectUriSchema = z.string().refine(isRedirectUri, says(connectMessages.redirectUri));

/** What a tool does: reads, saves a draft for its member, or proposes a change for a person to decide on (ADR 0082). */
export const toolWork = ['reads', 'drafts', 'proposes'] as const;

export type ToolWork = (typeof toolWork)[number];

/** A tool as an administrator sees it: what it is, and whether it is on here. */
export const agentToolSchema = z.object({
  name: toolNameSchema,
  title: z.string(),
  module: z.string(),
  carries: z.enum(outsideCeilings),
  does: z.enum(toolWork),
  enabled: z.boolean(),
  /** Whether the administrator lets it carry personal data. Always false for a tool that carries none. */
  personal: z.boolean(),
  /** When it was last switched (ADR 0089). Left out by a server that does not report it. */
  updatedAt: timestampSchema.optional(),
});

export type AgentTool = z.infer<typeof agentToolSchema>;

/** An agent the tenant has registered. It is a public client: it has no secret. */
export const agentClientSchema = z.object({
  id: idSchema,
  name: z.string(),
  redirectUris: z.array(z.string()),
  /** The most tool calls each connection of the agent may make in an hour. */
  callsPerHour: z.int(),
  removedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  /** When it last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: timestampSchema.optional(),
});

export type AgentClient = z.infer<typeof agentClientSchema>;

export const agentClientInputSchema = z.strictObject({
  name: line(100, connectMessages.agentClientName),
  redirectUris: z
    .array(redirectUriSchema)
    .min(1, says(connectMessages.redirectUris))
    .max(MAX_REDIRECT_URIS, says(connectMessages.redirectUris))
    .refine(...listedOnce),
  callsPerHour: z
    .int(says(connectMessages.callsPerHour))
    .min(1, says(connectMessages.callsPerHour))
    .max(MAX_AGENT_CALLS_PER_HOUR, says(connectMessages.callsPerHour))
    .default(DEFAULT_AGENT_CALLS_PER_HOUR),
});

export type AgentClientInput = z.infer<typeof agentClientInputSchema>;

/** Changing the limit of each of an agent's connections. */
export const agentLimitInputSchema = agentClientInputSchema.pick({ callsPerHour: true });

export type AgentLimitInput = z.infer<typeof agentLimitInputSchema>;

/** One member's grant to one agent. `mine` says whether the reader made it. */
export const agentConnectionSchema = z.object({
  id: idSchema,
  client: z.object({ id: idSchema, name: z.string() }),
  membershipId: idSchema,
  mine: z.boolean(),
  tools: z.array(toolNameSchema),
  ceiling: z.enum(outsideCeilings),
  createdAt: timestampSchema,
  lastUsedAt: timestampSchema.nullable(),
  expiresAt: timestampSchema,
  revokedAt: timestampSchema.nullable(),
  revokeReason: z.enum(revokeReasons).nullable(),
});

export type AgentConnection = z.infer<typeof agentConnectionSchema>;

/** When the settings for agents last changed, or null while they are as shipped (ADR 0089). Left out by a server that does not report it. */
const settingsChanged = timestampSchema.nullable().optional();

/** Everything on the administrator's agent access screen. */
export const agentAccessSchema = z.object({
  enabled: z.boolean(),
  updatedAt: settingsChanged,
  /** The address of this funder's MCP endpoint: what an administrator gives an agent to connect to. */
  endpoint: z.string(),
  tools: z.array(agentToolSchema),
  clients: z.array(agentClientSchema),
  connections: z.array(agentConnectionSchema),
});

export type AgentAccess = z.infer<typeof agentAccessSchema>;

export const agentAccessInputSchema = z.strictObject({ enabled: z.boolean() });

export type AgentAccessInput = z.infer<typeof agentAccessInputSchema>;

export const agentAccessStateSchema = z.object({
  enabled: z.boolean(),
  updatedAt: settingsChanged,
});

export type AgentAccessState = z.infer<typeof agentAccessStateSchema>;

/** Switching a tool on or off for the tenant, and whether it may carry personal data. */
export const agentToolInputSchema = z.strictObject({
  tool: toolNameSchema,
  enabled: z.boolean(),
  personal: z.boolean(),
});

export type AgentToolInput = z.infer<typeof agentToolInputSchema>;

/** A member's own connections, with the title of each tool the server offers, to name what a connection may use. */
export const myConnectionsSchema = z.object({
  connections: z.array(agentConnectionSchema),
  tools: z.array(z.object({ name: toolNameSchema, title: z.string(), does: z.enum(toolWork) })),
});

export type MyConnections = z.infer<typeof myConnectionsSchema>;

/** What an agent's request to connect names, as the consent screen passes it on. */
export const consentQuerySchema = z.strictObject({
  clientId: idSchema,
  redirectUri: z.string().min(1).max(MAX_REDIRECT_URI_LENGTH),
});

export type ConsentQuery = z.infer<typeof consentQuerySchema>;

/** What the consent screen shows: the agent, and the tools the member may grant it. */
export const consentSchema = z.object({
  client: z.object({ id: idSchema, name: z.string() }),
  /** Who gives the tokens: sent back to the agent with a refusal, as with a code (RFC 9207). */
  issuer: z.string(),
  tools: z.array(
    z.object({
      name: toolNameSchema,
      title: z.string(),
      module: z.string(),
      carries: z.enum(outsideCeilings),
      does: z.enum(toolWork),
      /** Whether the member may let this tool carry personal data. */
      personal: z.boolean(),
    }),
  ),
});

export type Consent = z.infer<typeof consentSchema>;

/**
 * A member's approval. `codeChallenge` is the agent's PKCE challenge, made
 * with S256 and no other method; `state` is the agent's own value, passed
 * back unread.
 */
export const authorisationInputSchema = z.strictObject({
  clientId: idSchema,
  redirectUri: z.string().min(1).max(MAX_REDIRECT_URI_LENGTH),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  tools: z
    .array(toolNameSchema)
    .min(1, says(connectMessages.agentTools))
    .max(MAX_CONNECTION_TOOLS, says(connectMessages.agentTools))
    .refine(...listedOnce),
  personal: z.boolean(),
  state: z.string().max(500).optional(),
});

export type AuthorisationInput = z.infer<typeof authorisationInputSchema>;

/** Where the console sends the member's browser next: the agent's return address, with a code. */
export const authorisationSchema = z.object({ redirectTo: z.string() });

export type Authorisation = z.infer<typeof authorisationSchema>;

/** What an agent may draft for its member (issue #127): words a person reads before anything is done with them. */
export const draftKinds = ['note', 'email', 'summary'] as const;

export type DraftKind = (typeof draftKinds)[number];

/** Where a draft has got to: waiting for its member, or used or discarded by them. */
export const draftStates = ['waiting', 'used', 'discarded'] as const;

export type DraftState = (typeof draftStates)[number];

export const MAX_DRAFT_TITLE_LENGTH = 200;
export const MAX_DRAFT_BODY_LENGTH = 20_000;
/** The most drafts a member's list shows, the newest first. */
export const LISTED_DRAFTS = 100;

/** The drafting tool's arguments, as the agent sends them. */
export const agentDraftInputSchema = z.strictObject({
  kind: z.enum(draftKinds).describe('note, email or summary'),
  title: z
    .string()
    .trim()
    .min(1)
    .max(MAX_DRAFT_TITLE_LENGTH)
    .describe('A short title the person will see in their list of drafts'),
  body: z
    .string()
    .trim()
    .min(1)
    .max(MAX_DRAFT_BODY_LENGTH)
    .describe('The words of the draft, as plain text'),
  recordId: idSchema
    .optional()
    .describe('The id of the record the draft is about, from an answer of another tool'),
});

export type AgentDraftInput = z.infer<typeof agentDraftInputSchema>;

/** A draft an agent wrote, as its member sees it. */
export const agentDraftSchema = z.object({
  id: idSchema,
  kind: z.enum(draftKinds),
  title: z.string(),
  body: z.string(),
  recordId: idSchema.nullable(),
  agent: z.object({ id: idSchema, name: z.string() }),
  connectionId: idSchema,
  state: z.enum(draftStates),
  createdAt: timestampSchema,
  settledAt: timestampSchema.nullable(),
});

export type AgentDraft = z.infer<typeof agentDraftSchema>;

export const myDraftsSchema = z.object({ drafts: z.array(agentDraftSchema) });

export type MyDrafts = z.infer<typeof myDraftsSchema>;
