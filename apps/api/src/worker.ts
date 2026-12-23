// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starts the worker: `node src/worker.ts`, from the API's image (ADR 0009).
// It runs the job handlers as app_worker and pg-boss as app_queue, opens no
// port, and checks its settings, as main.ts does, before any connection.

// Installs the outbound rules (ADR 0010). Keep it first: it must run before any
// other module loads and can make a request.
import './outbound/install.ts';

import { createDatabase } from '@pixel-scientists/db';
import { startJobSender, startWorker, stopJobSender, stopWorker } from '@pixel-scientists/db/jobs';

import { ConfigError } from './config.ts';
import { createSender } from './email/sender.ts';
import { createSmtpTransport } from './email/transport.ts';
import { createLogger } from './logger.ts';
import { pinnedFetch } from './outbound/pinned.ts';
import { proxyProblems } from './outbound/proxy.ts';
import {
  createFileService,
  createFilesJob,
  createJobFiles,
  createJobCopies,
  createJobOutputs,
  createScannerStorage,
  createStorage,
} from './platform/files/index.ts';
import { startTelemetry } from './telemetry/index.ts';
import { jobLogger } from './worker/job-logger.ts';
import { OPEN_GRANTS_STATEMENT_MS } from './worker/jobs/open-grants.ts';
import { workerModuleJobs } from './worker/module-jobs.ts';
import { handlerRegistry } from './worker/registry.ts';
import { schedules } from './worker/schedules.ts';
import { loadWorkerSettings, type WorkerSettings } from './worker/settings.ts';
import { shutDown } from './worker/shutdown.ts';

function readSettings(): WorkerSettings | undefined {
  try {
    const problems = proxyProblems(process.env);
    if (problems.length > 0) throw new ConfigError(problems);
    return loadWorkerSettings(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const lines = error.problems.map((problem) => `  - ${problem}`);
    process.stderr.write(
      `The worker cannot start because its settings are not valid:\n${lines.join('\n')}\n`,
    );
    return undefined;
  }
}

/** The daily list download's address and a client pinned to its host, when one is configured. */
function sanctionsList(url: URL | undefined) {
  return url === undefined ? undefined : { url, fetcher: pinnedFetch(url) };
}

async function main(): Promise<void> {
  const settings = readSettings();
  if (settings === undefined) {
    process.exitCode = 1;
    return;
  }
  const telemetry = startTelemetry({ service: 'worker', settings: settings.telemetry });
  const logger = createLogger({ level: settings.logLevel });
  const onError = (error: Error) => {
    logger.error({ err: error }, 'The job queue reported a problem');
  };
  const { database } = settings;
  const mail = {
    sender: createSender(settings.smtp, logger, createSmtpTransport(settings.smtp)),
    portalOrigin: settings.portalOrigin,
    consoleAddress: settings.consoleAddress,
  };
  const connection = { host: database.host, port: database.port, database: database.database };
  const tls = database.tls === undefined ? {} : { tls: database.tls };
  const log = (message: string, error: Error) => {
    logger.error({ err: error }, message);
  };
  const db = createDatabase<unknown>({
    host: database.host,
    port: database.port,
    database: database.database,
    tls: database.tls,
    role: 'app_worker',
    password: settings.workerPassword.reveal(),
    applicationName: 'tps-worker',
    log,
  });
  const openGrantsDb = createDatabase<unknown>({
    host: database.host,
    port: database.port,
    database: database.database,
    tls: database.tls,
    role: 'app_worker',
    password: settings.workerPassword.reveal(),
    applicationName: 'tps-worker-open-grants',
    maxConnections: 1,
    statementTimeoutMillis: OPEN_GRANTS_STATEMENT_MS,
    // The client gives up a little after the database would.
    queryTimeoutMillis: OPEN_GRANTS_STATEMENT_MS + 60_000,
    log,
  });
  const closeDatabases = async () => {
    await Promise.all([db.destroy(), openGrantsDb.destroy()]);
  };
  let sender;
  let runner;
  try {
    sender = await startJobSender(db, onError);
    runner = await startWorker({
      queue: {
        ...connection,
        ...tls,
        password: settings.queuePassword.reveal(),
        applicationName: 'tps-worker-queue',
        maxConnections: 4,
      },
      setup: { db, sender, logger: jobLogger(logger) },
      handlers: handlerRegistry(
        jobLogger(logger),
        workerModuleJobs(mail, {
          jobs: sender,
          // Logged email's attachments are stored as uploads are (ADR 0062).
          files: createFileService(
            settings.files,
            createStorage(settings.files.storage, pinnedFetch(settings.files.storage.endpoint)),
            createScannerStorage(
              settings.files.storage,
              pinnedFetch(settings.files.storage.endpoint),
            ),
          ),
          jobFiles: createJobFiles(settings.files, pinnedFetch(settings.files.storage.endpoint)),
          settings: settings.modules,
          jobCopies: createJobCopies(settings.files, pinnedFetch(settings.files.storage.endpoint)),
          jobOutputs: createJobOutputs(
            settings.files,
            pinnedFetch(settings.files.storage.endpoint),
          ),
        }),
        createFilesJob(settings.files, pinnedFetch(settings.files.storage.endpoint)),
        undefined,
        sanctionsList(settings.modules.assure.sanctionsListUrl),
        { urls: settings.modules.assure.registerUrls ?? {}, fetcherFor: pinnedFetch },
        {
          sources: settings.modules.atlas?.sources ?? [],
          fetcherFor: pinnedFetch,
          database: openGrantsDb,
        },
      ),
      schedules,
      onError,
    });
  } catch (error) {
    logger.fatal({ err: error }, 'The worker could not start');
    if (sender !== undefined) await stopJobSender(sender);
    await telemetry.shutdown();
    await closeDatabases();
    process.exitCode = 1;
    return;
  }
  const started = { runner, sender };

  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Stopping');
    void shutDown({
      stopJobs: (limit) => stopWorker(started.runner, limit),
      telemetry: () => telemetry.shutdown(),
      sender: () => stopJobSender(started.sender),
      database: closeDatabases,
    }).then((failed) => {
      if (failed > 0) process.exitCode = 1;
      logger.info('Stopped');
    });
  };
  process.once('SIGINT', () => {
    stop('SIGINT');
  });
  process.once('SIGTERM', () => {
    stop('SIGTERM');
  });
  process.once('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'An uncaught exception ended the process');
    process.exit(1);
  });
  process.once('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'An unhandled rejection ended the process');
    process.exit(1);
  });
  logger.info('The worker is running');
}

await main();
