// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a person reads a change an agent proposes to a monitoring visit (ADR
// 0082): its date, how it takes place and its findings. handlers.ts saves
// the visit whole, so the rest goes back as it stands. An agent proposes
// nothing about who goes, the checklist's answers or the evidence.

import { funderFormats } from '@pixel-scientists/db';
import type { Proposable } from '@pixel-scientists/domain/api';
import { formatDay } from '@pixel-scientists/domain/platform';

import type { Visit, VisitUpdate } from '../../contracts/index.ts';
import type { ChecklistContext, Tx } from '../checklists/context.ts';

type VisitChange = {
  readonly visitedOn?: string | undefined;
  readonly type?: Visit['type'] | undefined;
  readonly findings?: string | undefined;
};

const types: Readonly<Record<Visit['type'], string>> = {
  in_person: 'In person',
  video_call: 'Video call',
  phone_call: 'Phone call',
};

export function visitProposal(
  /** The visit as it reads now, held until the request ends; fails for one that is not there. */
  holdVisitRecord: (tx: Tx, visitId: string) => Promise<Visit>,
): Proposable<Tx, ChecklistContext, { readonly visitId: string }, VisitChange, VisitUpdate> {
  return {
    async read({ tx, params: { visitId } }) {
      const visit = await holdVisitRecord(tx, visitId);
      return {
        record: {
          id: visitId,
          label: `Visit to ${visit.organisationName}`,
          path: `/assure/visits/${visitId}`,
          partyId: visit.organisationId,
        },
        now: {
          visitedOn: visit.visitedOn,
          planned: visit.planned,
          type: visit.type,
          findings: visit.findings,
          attendeePersonIds: visit.attendeePersonIds,
          followUps: visit.followUps,
          evidence: visit.evidence.map(({ fileId, caption, itemId }) => ({
            fileId,
            caption,
            itemId,
          })),
        },
      };
    },
    words: async ({ tx, values }) => ({
      ...(typeof values['type'] === 'string'
        ? { type: types[values['type'] as Visit['type']] }
        : {}),
      ...(typeof values['visitedOn'] === 'string'
        ? { visitedOn: formatDay(values['visitedOn'], undefined, await funderFormats(tx)) }
        : {}),
    }),
  };
}
