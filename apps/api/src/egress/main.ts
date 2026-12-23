// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The outgoing proxy's process, which the Compose kit runs from the API's own
// image when TPS_EGRESS_PROXY is on (infra/compose/selfhost/compose.egress.yaml).
// It holds no secret and reaches no database. Its log has one line for each
// connection, with the host and port asked for: a refused line is how an
// operator learns what to add to the list.

import { createLogger } from '../logger.ts';
import { FIXED_PORT, PUBLIC_PORT } from '../outbound/tunnel.ts';
import { createEgressServer, systemTxt, type EgressEvent } from './server.ts';
import { EgressSettingsError, readEgressSettings, type EgressSettings } from './settings.ts';

function settings(): EgressSettings | undefined {
  try {
    return readEgressSettings(process.env);
  } catch (error) {
    if (!(error instanceof EgressSettingsError)) throw error;
    process.stderr.write(`The outgoing proxy cannot start: ${error.message}\n`);
    return undefined;
  }
}

const MESSAGES = {
  opened: 'Opened an outgoing connection',
  refused: 'Refused an outgoing connection',
  failed: 'An outgoing connection failed',
} as const;

const read = settings();
if (read === undefined) process.exitCode = 1;
else {
  const logger = createLogger({ level: 'info', service: 'tps-egress' });
  const record = ({ outcome, ...event }: EgressEvent): void => {
    logger[outcome === 'opened' ? 'info' : 'warn']({ outcome, ...event }, MESSAGES[outcome]);
  };
  const listeners = [
    {
      port: PUBLIC_PORT,
      server: createEgressServer({
        allowed: read.allowed,
        privateAddresses: false,
        lookupTxt: systemTxt,
        record,
      }),
    },
    {
      port: FIXED_PORT,
      server: createEgressServer({ allowed: read.fixed, privateAddresses: true, record }),
    },
  ];
  for (const { port, server } of listeners) server.listen(port, '0.0.0.0');
  logger.info(
    { allowed: read.allowed.length, fixed: read.fixed.length },
    'The outgoing proxy is listening',
  );
  // An open tunnel would keep the process alive, so it goes at once.
  const stop = (): never => process.exit(0);
  process.once('SIGTERM', stop).once('SIGINT', stop);
}
