// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Builds the application: the server (server.ts), the OpenAPI document and
// the routes. It takes everything it depends on as arguments, so tests can
// build it with a fake database check and no network.
//
// The probes and the OpenAPI document are at the root. Every route with a
// contract is served under apiBasePath, as the apps call it (ADR 0004).

import { apiBasePath } from '@pixel-scientists/domain/api';
import swagger from '@fastify/swagger';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { suiteName } from '@pixel-scientists/domain/platform';

import manifest from '../package.json' with { type: 'json' };
import type { SubjectRules } from './audit/writer.ts';
import { auditFor, type AuthModule } from './context.ts';
import type { InTenant } from './database.ts';
import type { WorkflowService } from './platform/approvals/index.ts';
import type { FileService, UploadGate } from './platform/files/index.ts';
import { withTenantScope, type ScopeResolvers } from './policy/index.ts';
import { registerLimits, type LimitOptions } from './limits/index.ts';
import { noClients, withClients } from './modules/connect-access.ts';
import { agentGateway, agentGatewayRoutes } from './modules/connect-mcp.ts';
import type { AgentEndpoint } from './modules/types.ts';
import { createReadinessCheck, healthRoutes } from './routes/health.ts';
import { openApiRoutes } from './routes/openapi.ts';
import { documentedWebhooks } from './routes/webhook-events.ts';
import {
  documentRawUploads,
  documentRoute,
  isRegisteredFromContract,
  registerRoutes,
  type Route,
} from './routes/register.ts';
import { registerPublicCaching } from './public/caching.ts';
import { registerUnsubscribeTransport } from './public/unsubscribe/index.ts';
import { createServer } from './server.ts';
import { registerTelemetry, type Telemetry } from './telemetry/index.ts';

export interface AppOptions {
  logger: FastifyBaseLogger;
  /** Resolves if the database answers, and rejects if it does not. */
  checkDatabase: () => Promise<void>;
  /** How long `/health/ready` waits for the database. Defaults to 2 seconds. */
  readinessTimeoutMs?: number;
  /** Runs a request's work in one transaction for its tenant. Console and portal routes need it. */
  inTenant?: InTenant;
  /** Stores and sends files for the handlers' `context.files`. Without it, they fail. */
  files?: FileService;
  /** Binds the workflow service to the handlers' `context.workflow`. Without it, they fail. */
  workflow?: WorkflowService;
  /** Reads sessions and serves the auth routes (S02-07). Without it, nobody is signed in. */
  auth?: AuthModule;
  /** Reads an API client's bearer token in place of a session (ADR 0044). Without it, no client is let in. */
  clients?: Parameters<typeof withClients>[0];
  /** What the agent endpoint is served from (ADR 0056). Without it, there is no endpoint. */
  agents?: AgentEndpoint | undefined;
  /** The routes of every module, from their contracts. */
  routes?: readonly Route[];
  /** Each module's scope rule resolvers, by rule id. The platform adds `tenant`. */
  resolvers?: ScopeResolvers;
  /** Each module's rules for the party an audit event is about, by action. */
  subjectRules?: SubjectRules;
  /** Addresses or ranges of the reverse proxies to trust. None by default. */
  trustProxy?: readonly string[];
  /** The counters and key behind the request limits (S11-36). Without them, nothing is limited. */
  limits?: LimitOptions;
  /** Counts and limits raw uploads before their bodies are read (ADR 0030). Without it, none is limited. */
  uploads?: UploadGate;
  /** Traces and request metrics. Without it, or while it is off, nothing is recorded. */
  telemetry?: Telemetry;
  /** The release tag the image was built for, which `/health` reports. */
  release?: string | undefined;
}

const noDatabase: InTenant = () =>
  Promise.reject(new Error('The API was built without a database.'));

const signedOut: AuthModule['readSession'] = () => Promise.resolve({ app: null, session: null });

const DEFAULT_READINESS_TIMEOUT_MS = 2000;

/**
 * The only routes without a contract, so without a permission or a scope
 * rule (Fastify adds each HEAD). The agent endpoint and its two documents
 * (ADR 0056) are among them: the endpoint reads its own token, and each
 * tool call it makes goes through a route that has a contract.
 */
const ROUTES_WITHOUT_CONTRACT: ReadonlySet<string> = new Set([
  ...['/health', '/health/ready', '/openapi.json'].flatMap((url) => [`GET ${url}`, `HEAD ${url}`]),
  ...agentGatewayRoutes.map((route) => route.replace(' ', ` ${apiBasePath}`)),
]);

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = createServer(options.logger, { trustProxy: options.trustProxy ?? [] });

  // Every other route is registered from a contract, which the policy enforces.
  app.addHook('onRoute', (route) => {
    const methods = [route.method].flat();
    const allowed = methods.every((method) =>
      ROUTES_WITHOUT_CONTRACT.has(`${method} ${route.url}`),
    );
    if (!allowed && !isRegisteredFromContract(route)) {
      throw new Error(`${methods.join(', ')} ${route.url} has no route contract.`);
    }
  });

  if (options.telemetry !== undefined) registerTelemetry(app, options.telemetry);
  // After telemetry, so a refusal is traced; before anything reads the request.
  const limitSessions =
    options.limits === undefined
      ? (read: AuthModule['readSession']) => read
      : registerLimits(app, options.limits);
  registerPublicCaching(app);

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: `${suiteName} API`,
        description: `The ${suiteName} grants management API.`,
        version: manifest.version,
        license: { name: 'AGPL-3.0-or-later', identifier: 'AGPL-3.0-or-later' },
      },
      servers: [{ url: apiBasePath }],
      tags: [{ name: 'Health', description: 'Probes for the platform that runs the API.' }],
    },
    transform: documentRoute,
    transformObject: (document) => ({
      ...documentRawUploads(document),
      webhooks: documentedWebhooks(),
    }),
  });

  await app.register(healthRoutes, {
    release: options.release,
    checkReadiness: createReadinessCheck(
      options.checkDatabase,
      options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
    ),
  });
  await app.register(openApiRoutes);

  if (options.auth !== undefined) await app.register(options.auth.plugin);
  const gateway =
    options.agents === undefined ? undefined : agentGateway(options.agents, options.release);
  const deps = {
    // A tool call's own inner request is read first, then an API client's token, then a session.
    readSession: limitSessions(
      withClients(
        gateway?.readHandoff,
        withClients(
          options.clients ?? noClients,
          options.auth?.readSession.bind(options.auth) ?? signedOut,
        ),
      ),
    ),
    inTenant: options.inTenant ?? noDatabase,
    files: options.files,
    workflow: options.workflow,
    uploads: options.uploads,
    sessionProof: options.auth?.sessionProof?.bind(options.auth),
    resolvers: withTenantScope(options.resolvers ?? {}),
    audit: auditFor(options.subjectRules),
  };
  // Registering inside a plugin applies the prefix.
  await app.register(
    (scope) =>
      // A route that cannot be served rejects here, which stops start-up.
      new Promise<void>((resolve) => {
        // The one-click POST and an API client's token request arrive as forms, which only this scope's parser reads.
        if (
          options.routes?.some(
            ({ contract }) => 'oneClickUnsubscribe' in contract || 'clientToken' in contract,
          )
        ) {
          registerUnsubscribeTransport(scope);
        }
        registerRoutes(scope, options.routes ?? [], deps);
        gateway?.register(scope);
        resolve();
      }),
    { prefix: apiBasePath },
  );

  return app;
}
