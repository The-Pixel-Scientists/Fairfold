// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The entry point of `pnpm restore:erase-again` (erase-again-command.ts).

import { runEraseAgain } from './erase-again-command.ts';

process.exitCode = await runEraseAgain(process.argv.slice(2), process.env, {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
});
