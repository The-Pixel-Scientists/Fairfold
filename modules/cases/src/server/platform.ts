// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Case Management gives the platform (ADR 0016, ADR 0081). The jobs
// and an administrator doing these things may not open the cases they are
// about, so each goes through one approved function in the database, and
// none gives back anything that would show a person has a case.

import type {
  ErasureContribution,
  SubjectDataContribution,
} from '@pixel-scientists/domain/platform/subject-access';
import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';
import type { RepointParty } from '@pixel-scientists/party/contracts';

import { caseAuditActions, type CaseAuditAction } from '../contracts/index.ts';
import { casesDb, isoOrNull, type Tx } from './context.ts';

// ------------------------------------------------------------- subject access

/** A calendar month to answer a request in; the date the member dealing with it works to is on the request. */
const REPLY_DAYS = 30;

/**
 * No case is ever in the file (ADR 0081). Each about the person waits for
 * someone on it to release a copy or withhold it, and they are told so. The
 * file reads the same whether or not there was one.
 */
export const casesSubjectData: SubjectDataContribution<'cases', Tx> = {
  module: 'cases',
  async subjectData(tx, subjectPartyId) {
    await casesDb(tx)
      .selectNoFrom((eb) =>
        eb
          .fn('cases.hold_back_copies', [
            eb.cast(eb.val(subjectPartyId), 'uuid'),
            eb.cast(eb.val(new Date(Date.now() + REPLY_DAYS * 86_400_000).toISOString()), 'date'),
          ])
          .as('asked'),
      )
      .execute();
    return {};
  },
};

// -------------------------------------------------------------------- erasure

interface Erased {
  readonly clients: number;
  readonly files: number;
  readonly cases: readonly string[];
}

export async function eraseCases(
  tx: Tx,
  what: 'person' | 'due',
  target: string | null,
): Promise<Erased> {
  const { erased } = await casesDb(tx)
    .selectNoFrom((eb) =>
      eb
        .fn<Erased>('cases.erase', [
          eb.val(what),
          eb.cast(eb.val(target), 'uuid'),
          eb.cast(eb.val(null), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

/**
 * Runs after party's own part, which marks the person erased; anyone else is
 * skipped. It counts nothing back: whoever asks for the erasure reads the
 * counts, and a count of cases would say the person had one. The database
 * writes each case's event, which only someone who can open that case sees.
 */
export const casesErasure: ErasureContribution<'cases', Tx> = {
  module: 'cases',
  async erase(tx, subjects) {
    for (const { partyId } of subjects) {
      const { erased } = await tx
        .selectNoFrom((eb) =>
          eb
            .fn<boolean>('party.is_erased', [
              eb.fn<string>('app.current_tenant_id', []),
              eb.cast<string>(eb.val(partyId), 'uuid'),
            ])
            .as('erased'),
        )
        .executeTakeFirstOrThrow();
      if (erased) await eraseCases(tx, 'person', partyId);
    }
    return {};
  },
};

// --------------------------------------------------------------- party merges

/** Follows a merge in CRM and an undo of one, telling whoever merged them nothing. */
export const casesRepoint: RepointParty<Tx> = {
  module: 'cases',
  keepsOwnRecord: true,
  async repoint(tx, { loserId, survivorId }) {
    await repoint(tx, loserId, survivorId, false);
    return { ok: true, rows: [] };
  },
  async restore(tx, { loserId, survivorId }) {
    await repoint(tx, loserId, survivorId, true);
    return { ok: true, rows: [] };
  },
};

const repoint = (tx: Tx, from: string, to: string, undo: boolean) =>
  casesDb(tx)
    .selectNoFrom((eb) =>
      eb
        .fn<number>('cases.repoint_party', [
          eb.cast(eb.val(from), 'uuid'),
          eb.cast(eb.val(to), 'uuid'),
          eb.val(undo),
        ])
        .as('moved'),
    )
    .execute();

// ------------------------------------------------------------------ warehouse

/** Fewer than this in one figure could point to a person, so it is left out and marked. */
const FEWEST = 5;
const MONTHS = 36;

const FIGURES = ['referred', 'opened', 'closed', 'declined', 'waiting', 'open'] as const;

/** A number that may leave: itself, or null with `withheld` when it is from 1 to 4. */
export const mayLeave = (n: number): boolean => n === 0 || n >= FEWEST;

type Figures = Readonly<Record<(typeof FIGURES)[number], number>> & {
  /** How many cases `wait_days` is the middle of. */
  readonly waited: number;
  readonly wait_days: string | null;
};

interface CaseMonth extends Figures {
  service_id: string;
  month: Date;
}

/** One service's month as it may leave. */
export function leavingFigures(row: Figures) {
  const kept = (n: number) => (mayLeave(n) ? n : null);
  return {
    referred: kept(row.referred),
    opened: kept(row.opened),
    closed: kept(row.closed),
    declined: kept(row.declined),
    waiting: kept(row.waiting),
    open: kept(row.open),
    // A middle of a few people's waits is as good as saying who. `opened` cannot
    // stand in for how many: a case that moved counts under the service it started at.
    wait_days: row.waited >= FEWEST && row.wait_days !== null ? Number(row.wait_days) : null,
    withheld: FIGURES.some((figure) => !mayLeave(row[figure])),
  };
}

/** Counts by service and month, and nothing else. */
export const casesWarehouse: WarehouseContribution<'cases', Tx> = {
  module: 'cases',
  contractVersion: 1,
  tables: {
    async case_service(tx) {
      const rows = await casesDb(tx)
        .selectFrom('cases.service')
        .select(['id', 'name', 'archived_at'])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        archived_at: isoOrNull(row.archived_at),
      }));
    },
    async case_month(tx) {
      const rows = await casesDb(tx)
        .selectFrom((eb) => eb.fn<CaseMonth>('cases.counts', [eb.val(MONTHS)]).as('c'))
        .selectAll()
        .select((eb) => eb.cast<string>('c.month', 'text').as('first_day'))
        .execute();
      return rows.map((row) => ({
        id: `${row.service_id}:${row.first_day}`,
        service_id: row.service_id,
        month: row.first_day,
        ...leavingFigures(row),
      }));
    },
  },
};

// ------------------------------------------------------------------ audit log

type SubjectRule = { readonly none: string };

const setUp: SubjectRule = { none: "The organisation's own set-up, about nobody." };
const aboutCase: SubjectRule = {
  none: 'About the case, which the event names. The person is left off it, so that nothing outside a case says someone has one (ADR 0081).',
};

export const casesSubjectRules = Object.fromEntries(
  caseAuditActions.map((action) => [action, action.startsWith('cases.case.') ? aboutCase : setUp]),
) as Readonly<Record<CaseAuditAction, SubjectRule>>;
