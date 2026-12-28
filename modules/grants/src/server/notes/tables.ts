// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants tables the note handlers use (migration 0052 and the tables it
// refers to). Inserts take `tenant_id` from `app.current_tenant_id()`,
// the transaction's own tenant, never from a value.

import type { ApplicationStatus } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

type NoteTables = {
  'grants.application': {
    id: string;
    applicant_person_id: string;
    status: ApplicationStatus;
  };
  'grants.application_note': { tenant_id: string; note_id: string; application_id: string };
};

export const noteDb = (tx: Tx) => tx.$extendTables<NoteTables>();
