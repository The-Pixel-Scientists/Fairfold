// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Rule 9 for approvals (ADR 0038): only a named member's request changes an
// approval. No worker handler, job or timer decides, withdraws or closes a
// request; the service in this folder is the one writer. A module's request
// handler may call the service, as the session's member, through
// `context.workflow`: each file that does is named below, so a new caller is
// a deliberate change that a reviewer sees.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const src = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const root = join(src, '..', '..', '..');

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const WRITES = /\.(?:decide|withdraw)\(|approval_(?:request|decision)|workflow\.request\(/;

/**
 * Request handlers that reach the service through `context.workflow`, in a
 * member's own request, and the files that read where a request stands
 * through a module's link table. None writes an approval table itself.
 */
const HANDLERS = [
  // Payments (ADR 0052): a member proposes, approves, rejects or withdraws a
  // change to bank details, and submits, approves, rejects or cancels a run.
  'modules/finance/src/server/bank-details.ts',
  'modules/finance/src/server/runs.ts',
  // Reads alone: the approvals a version or a run has, and the types they are read with.
  'modules/finance/src/server/approvals.ts',
  'modules/finance/src/server/context.ts',
  // And who has approved a run or its bank details, to say who still could (#1138).
  'modules/finance/src/server/independence.ts',
  // Subject access lists the column that names a version's request, and reads it alone.
  'modules/finance/src/server/subject-data.ts',
  // Money owed (ADR 0073): a member asks to write off what is left, approves,
  // turns down or withdraws it; the other file reads where the request stands.
  'modules/finance/src/server/owed-write-offs.ts',
  'modules/finance/src/server/owed-read.ts',
  // Grants (ADR 0038): a member asks for, approves, rejects or withdraws a
  // variation of an agreed award; the kind reads where a request stands.
  'modules/grants/src/server/award/handlers.ts',
  'modules/grants/src/server/award/approvals.ts',
  'modules/grants/src/server/award/tables.ts',
  // And new dates for an agreed grant (ADR 0098), which a member asks for.
  'modules/grants/src/server/terms/changes.ts',
  // Reads alone: whether the variation an ask led to has been approved (ADR 0097).
  'modules/grants/src/server/variation-requests/read.ts',
  'modules/grants/src/server/variation-requests/tables.ts',
  // And a programme's case (#208): put forward, approved, rejected or withdrawn.
  'modules/grants/src/server/programme/case.ts',
  // Grants: a member asks for, signs off, turns down or withdraws a move
  // along a round's flow that needs sign-off (flow/).
  'modules/grants/src/server/flow/handlers.ts',
  // And an award under the delegated authority (#334): recording asks for
  // approval, or withdraws the recorder's own request when the award changes;
  // the rest read where a request stands, or name it on the decision.
  'modules/grants/src/server/decisions/authority.ts',
  'modules/grants/src/server/decisions/award-authority.ts',
  'modules/grants/src/server/decisions/read.ts',
  'modules/grants/src/server/decisions/record.ts',
  'modules/grants/src/server/decisions/release.ts',
  'modules/grants/src/server/decisions/tables.ts',
  // Subject access lists the column that names it, and reads it alone.
  'modules/grants/src/server/subject-data.ts',
  // Fund Accounting (ADR 0072): a member asks for, approves, turns down or
  // withdraws a move between budgets; the kind reads where a request stands.
  'modules/funds/src/server/moves.ts',
  'modules/funds/src/server/approvals.ts',
  'modules/funds/src/server/context.ts',
  // Volunteers (ADR 0076): whoever checked an expense claim asks for approval
  // or takes the request back, and another member approves or refuses it.
  'modules/volunteers/src/server/expenses.ts',
  // Reads alone: where a claim's request stands, the types it is read with
  // and the column subject access lists.
  'modules/volunteers/src/server/approvals.ts',
  'modules/volunteers/src/server/context.ts',
  'modules/volunteers/src/server/subject-data.ts',
  // Recruitment (ADR 0077): a member asks for a vacancy to be approved or
  // takes the request back, and another member approves or refuses it.
  'modules/people/src/server/vacancy-status.ts',
  // Reads alone: where a vacancy's request stands and the types it is read with.
  'modules/people/src/server/approvals.ts',
  'modules/people/src/server/context.ts',
  'modules/people/src/server/vacancies.ts',
  // Membership (ADR 0078): a member of staff asks for an application to be
  // approved or takes the request back, and another approves or refuses it.
  'modules/membership/src/server/applications.ts',
  // Whoever applied takes their application back, or a membership ends, which
  // withdraws the request where the same person made it.
  'modules/membership/src/server/portal.ts',
  'modules/membership/src/server/withdrawing.ts',
  // Reads alone: where an application's request stands, the types it is read
  // with and the column subject access lists.
  'modules/membership/src/server/application-rows.ts',
  'modules/membership/src/server/approvals.ts',
  'modules/membership/src/server/context.ts',
  'modules/membership/src/server/subject-data.ts',
  // Bid Manager (ADR 0087): a member asks for a bid to be signed off, signs it
  // off, sends it back or withdraws the request.
  'modules/finder/src/server/bids.ts',
  'modules/finder/src/server/sign-off.ts',
  // Reads alone: where a bid's request stands, and the types it is read with.
  'modules/finder/src/server/overview.ts',
  'modules/finder/src/server/context.ts',
  // Activities (ADR 0074): a member puts a supplier forward, and someone else
  // approves or rejects it; the kind reads where a request stands.
  'modules/dca/src/server/buying.ts',
  'modules/dca/src/server/approvals.ts',
  'modules/dca/src/server/context.ts',
  // Its audit rule and its part of a subject access answer name the column alone.
  'modules/dca/src/contracts/audit.ts',
  'modules/dca/src/server/audit.ts',
  'modules/dca/src/server/subject-data.ts',
];

describe('who can change an approval', () => {
  it('is the service alone, and no worker, job or timer calls it', () => {
    const offenders = [
      ...sources(src),
      ...sources(join(root, 'modules')),
      ...sources(join(root, 'packages', 'db', 'src', 'jobs')),
    ]
      .filter((path) => !path.startsWith(join(src, 'platform', 'approvals') + sep))
      .filter((path) => WRITES.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path).split(sep).join('/'))
      .filter((path) => !HANDLERS.includes(path));

    expect(offenders).toEqual([]);
  });

  it('is never reached from a worker handler or the reminder job', () => {
    for (const path of [
      ...sources(join(src, 'worker')),
      join(src, 'worker.ts'),
      join(src, 'reminders.ts'),
    ]) {
      expect(readFileSync(path, 'utf8'), relative(root, path)).not.toMatch(/approval|workflow/i);
    }
  });
});
