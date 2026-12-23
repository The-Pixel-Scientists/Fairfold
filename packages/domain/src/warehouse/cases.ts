// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's warehouse tables (ADR 0016, ADR 0081): its services, and
// how many cases each had by month. There is no row for a case and none for
// a person. A number from 1 to 4 could point to someone, so it is left empty
// and the row says so.

import { column, nullable, type WarehouseTable } from './model.ts';

const counted = ['cases.case.id', 'cases.case_event.happened_on'] as const;

export const casesTables = {
  case_service: {
    module: 'cases',
    rows: 'Each service that takes cases, put away or not.',
    key: 'id',
    columns: {
      id: column('uuid', 'cases.service.id'),
      name: column('text', 'cases.service.name'),
      archived_at: nullable('timestamptz', 'cases.service.archived_at'),
    },
  },
  case_month: {
    module: 'cases',
    rows: 'Cases counted by service and month, for the last three years. Never a row for one case.',
    key: 'id',
    columns: {
      // The service's id and the month's first day, joined by a colon.
      id: column('text', 'cases.case_event.happened_on', 'cases.service.id'),
      service_id: column('uuid', 'cases.service.id'),
      month: column('date', 'cases.case_event.happened_on'),
      referred: nullable('integer', ...counted),
      opened: nullable('integer', ...counted),
      closed: nullable('integer', ...counted),
      declined: nullable('integer', ...counted),
      // On the waiting list, and open, at the end of the month or today.
      waiting: nullable('integer', ...counted),
      open: nullable('integer', ...counted),
      // Days from referral to opening, the middle one, where five or more were opened.
      wait_days: nullable('numeric', 'cases.case.referred_on', 'cases.case.opened_on'),
      // Whether any number in the row was from 1 to 4 and left empty.
      withheld: column('boolean', ...counted),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
