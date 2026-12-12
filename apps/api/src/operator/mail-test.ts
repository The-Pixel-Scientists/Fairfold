// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The entry point of the mail check (mail-test-command.ts).

import { runMailTest } from './mail-test-command.ts';

process.exitCode = await runMailTest(process.argv.slice(2), process.env, {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
});
