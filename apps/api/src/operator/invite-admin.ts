// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The entry point of `pnpm tenant:invite-admin` (invite-admin-command.ts).

import { runInviteAdmin } from './invite-admin-command.ts';

process.exitCode = await runInviteAdmin(process.argv.slice(2), process.env, {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
});
