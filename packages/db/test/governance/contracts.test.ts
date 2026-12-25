// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migration 0163 copy lists and caps from the governance
// contracts. This reads each check back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time
// rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface GovernanceContracts {
  readonly meetingStatuses: readonly string[];
  readonly delegatedActions: readonly string[];
  readonly holderKinds: readonly string[];
  readonly proposalStatuses: readonly string[];
  readonly voteChoices: readonly string[];
  readonly MAX_PROPOSAL_TEXT: number;
  readonly MAX_COMMENT: number;
  readonly MAX_AGENDA_ITEMS: number;
  readonly MAX_APPROVERS: number;
  readonly MAX_CEILING_MINOR: number;
}

const CONTRACTS = new URL('../../../../modules/governance/src/contracts/index.ts', import.meta.url);

let governance: GovernanceContracts;
/** Each check in the governance schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  governance = (await import(CONTRACTS.href)) as GovernanceContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'governance'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

function check(name: string): string {
  const definition = checks.get(name);
  if (definition === undefined) throw new Error(`There is no check named ${name}.`);
  return definition;
}

/** The text literals in a check, in order. */
const literals = (name: string) =>
  [...check(name).matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the governance checks in migration 0163', () => {
  it('copy the meeting statuses, the approvals and the kinds of holder', () => {
    expect(literals('meeting_status_check')).toEqual(governance.meetingStatuses);
    expect(literals('delegation_rule_action_check')).toEqual(governance.delegatedActions);
    expect(literals('delegation_rule_holder_kind_check')).toEqual(governance.holderKinds);
  });

  it('copy the caps on agenda items, approvers and a ceiling', () => {
    expect(check('agenda_item_position_check')).toBe(
      `CHECK ((("position" >= 0) AND ("position" <= ${String(governance.MAX_AGENDA_ITEMS - 1)})))`,
    );
    expect(check('delegation_rule_approvers_check')).toBe(
      `CHECK (((approvers >= 1) AND (approvers <= ${String(governance.MAX_APPROVERS)})))`,
    );
    expect(check('delegation_rule_ceiling_minor_check')).toBe(
      `CHECK (((ceiling_minor >= 0) AND (ceiling_minor <= '${String(governance.MAX_CEILING_MINOR)}'::bigint)))`,
    );
  });
});

describe('the governance checks in migrations 0471 and 0478', () => {
  it('copy what a proposal can be, the choices and how long its words are', () => {
    expect(literals('proposal_status_check')).toEqual(governance.proposalStatuses);
    expect(literals('proposal_answer_choice_check')).toEqual(governance.voteChoices);
    expect(check('proposal_body_check')).toBe(
      `CHECK (((char_length(body) >= 1) AND (char_length(body) <= ${String(governance.MAX_PROPOSAL_TEXT)})))`,
    );
    expect(check('proposal_comment_body_check')).toBe(
      `CHECK (((char_length(body) >= 1) AND (char_length(body) <= ${String(governance.MAX_COMMENT)})))`,
    );
    expect(check('meeting_comment_body_check')).toBe(check('proposal_comment_body_check'));
  });
});
