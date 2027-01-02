// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starts the API: `node src/main.ts`, or `pnpm dev` with reload.
//
// The settings are checked first. If one is missing or not valid, the process
// prints which, to standard error, and exits with status 1 before it opens a
// port or a database connection.

// Installs the outbound rules (ADR 0010). Keep it first: it must run before any
// other module loads and can make a request.
import './outbound/install.ts';

import { buildApp } from './app.ts';
import { loadAuthSettings, createAuth, type AuthSettings } from './auth/index.ts';
import { recordBreachSetting } from './breach-setting.ts';
import {
  ConfigError,
  loadConfig,
  loadModuleSettings,
  type Config,
  type ModuleSettings,
} from './config.ts';
import { openDatabase } from './database.ts';
import { clientReader } from './modules/connect-access.ts';
import {
  approvalKinds,
  createWorkflowService,
  publishApprovalDecided,
} from './platform/approvals/index.ts';
import {
  createFileService,
  createPublicFiles,
  createScannerStorage,
  createStorage,
  createUploadStorage,
  loadFileSettings,
  uploadGate,
  type FileSettings,
} from './platform/files/index.ts';
import { createSender } from './email/sender.ts';
import { createSmtpTransport } from './email/transport.ts';
import { loadLimitSettings, type LimitSettings } from './limits/index.ts';
import { createLogger } from './logger.ts';
import { composeModules, delegatedAuthority } from './modules.ts';
import { pinnedFetch } from './outbound/pinned.ts';
import {
  loadTelemetrySettings,
  startTelemetry,
  type TelemetrySettings,
} from './telemetry/index.ts';

/** Both groups of settings, with every problem in either reported together. */
function readSettings():
  | {
      config: Config;
      authSettings: AuthSettings;
      fileSettings: FileSettings;
      telemetrySettings: TelemetrySettings;
      limitSettings: LimitSettings;
      moduleSettings: ModuleSettings;
    }
  | undefined {
  const problems: string[] = [];
  const read = <T>(load: () => T): T | undefined => {
    try {
      return load();
    } catch (error) {
      if (error instanceof ConfigError) {
        problems.push(...error.problems);
        return undefined;
      }
      throw error;
    }
  };
  const config = read(() => loadConfig(process.env));
  const authSettings = read(() => loadAuthSettings(process.env));
  const fileSettings = read(() => loadFileSettings(process.env));
  const telemetrySettings = read(() => loadTelemetrySettings(process.env));
  const limitSettings = read(() => loadLimitSettings(process.env));
  const moduleSettings = read(() => loadModuleSettings(process.env));
  if (
    config === undefined ||
    authSettings === undefined ||
    fileSettings === undefined ||
    telemetrySettings === undefined ||
    limitSettings === undefined ||
    moduleSettings === undefined
  ) {
    process.stderr.write(`${new ConfigError(problems).message}\n`);
    return undefined;
  }
  return { config, authSettings, fileSettings, telemetrySettings, limitSettings, moduleSettings };
}

async function main(): Promise<void> {
  const settings = readSettings();
  if (settings === undefined) {
    process.exitCode = 1;
    return;
  }
  const { config, authSettings, fileSettings, telemetrySettings, limitSettings } = settings;
  const { moduleSettings } = settings;
  const telemetry = startTelemetry({ service: 'api', settings: telemetrySettings });

  const logger = createLogger({ level: config.logLevel });
  const database = openDatabase(config.database, logger);
  // The auth and module emails go through the configured mail server (S02-16b).
  const sender = createSender(config.smtp, logger, createSmtpTransport(config.smtp));
  // Better Auth refuses to start beside its own environment variables.
  let auth;
  try {
    auth = createAuth(authSettings, { database: config.database, log: logger, sender });
  } catch (error) {
    if (error instanceof ConfigError) process.stderr.write(`${error.message}\n`);
    else logger.fatal({ err: error }, 'The auth module could not be created');
    await telemetry.shutdown();
    await database.close();
    process.exitCode = 1;
    return;
  }
  // Closed in order: telemetry, the pools of the auth module, then the API's.
  const closeAll = async (): Promise<void> => {
    await telemetry.shutdown();
    await auth.close();
    await database.close();
  };
  if (!(await recordBreachSetting(auth, logger))) {
    await closeAll();
    process.exitCode = 1;
    return;
  }
  // ADR 0051: persona sign-in only on a database the demo seed marked.
  if (authSettings.demo === true) {
    let allowed = false;
    try {
      allowed = await auth.demoAllowed();
    } catch (error) {
      logger.fatal({ err: error }, 'Could not check for the demo mark');
    }
    if (!allowed) {
      process.stderr.write(
        'The API cannot start with TPS_DEMO=1: its database is not a demo database. ' +
          'Unset TPS_DEMO, or seed an empty database with packages/db/seed/demo.ts.\n',
      );
      await closeAll();
      process.exitCode = 1;
      return;
    }
    logger.warn('TPS_DEMO=1: anyone can sign in as a demo persona, with no password (ADR 0051)');
  }
  let app;
  try {
    const jobs = await database.startJobs((error) => {
      logger.error({ err: error }, 'The job queue reported a problem');
    });
    // The object store is a fixed destination: its own pinned client, not the global one.
    const files = createFileService(
      fileSettings,
      createStorage(fileSettings.storage, pinnedFetch(fileSettings.storage.endpoint)),
      createScannerStorage(fileSettings.storage, pinnedFetch(fileSettings.storage.endpoint)),
      {
        storage: createUploadStorage(
          fileSettings.storage,
          pinnedFetch(fileSettings.storage.endpoint),
        ),
        jobs,
      },
    );
    app = await buildApp({
      logger,
      release: config.release,
      checkDatabase: () => database.check(),
      inTenant: database.inTenant,
      files,
      workflow: createWorkflowService(
        approvalKinds,
        publishApprovalDecided(jobs),
        delegatedAuthority,
      ),
      auth,
      clients: clientReader(database.inTenant),
      ...composeModules({
        publicTenants: database.publicTenants,
        auth,
        log: logger,
        mail: { sender, portalOrigin: authSettings.origins.portal },
        embedOrigin: authSettings.embedOrigin,
        portalCss: config.portalCss,
        demo: authSettings.demo,
        jobs,
        database,
        files,
        publicFiles: createPublicFiles(fileSettings, pinnedFetch(fileSettings.storage.endpoint)),
        settings: moduleSettings,
        limitKey: limitSettings.key,
        agents: {
          consoleBase: `${authSettings.origins.console}${authSettings.consolePathPrefix ?? ''}`,
          accessLostSince: (userId, tenantId, since, app) =>
            auth.accessLostSince(userId, tenantId, since, app),
        },
      }),
      trustProxy: config.trustProxy,
      limits: { store: database.requestLimits, key: limitSettings.key },
      uploads: uploadGate({ store: database.requestLimits, key: limitSettings.key }),
      telemetry,
    });
  } catch (error) {
    // A route that cannot be served safely stops the API here, naming the route.
    logger.fatal({ err: error }, 'The API could not be built');
    await closeAll();
    process.exitCode = 1;
    return;
  }

  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Stopping');
    void app
      .close()
      .then(closeAll)
      .then(
        () => {
          logger.info('Stopped');
        },
        (error: unknown) => {
          logger.error({ err: error }, 'The API did not stop cleanly');
          process.exitCode = 1;
        },
      );
  };
  process.once('SIGINT', () => {
    stop('SIGINT');
  });
  process.once('SIGTERM', () => {
    stop('SIGTERM');
  });
  // Log what ended the process, as a JSON line, rather than leave a stack trace
  // on standard error.
  process.once('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'An uncaught exception ended the process');
    process.exit(1);
  });
  process.once('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'An unhandled rejection ended the process');
    process.exit(1);
  });

  try {
    await app.listen({ host: config.listen.host, port: config.listen.port });
  } catch (error) {
    logger.fatal({ err: error }, 'The API could not start listening');
    await app.close();
    await closeAll();
    process.exitCode = 1;
  }
}

await main();
