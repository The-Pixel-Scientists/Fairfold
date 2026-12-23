// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a person reads a note, call, meeting or email an agent proposes for a
// timeline (ADR 0082). read.ts records it. It adds to the timeline and
// alters nothing there, so every part starts from nothing.

import type { Proposable } from '@pixel-scientists/domain/api';
import { momentWords, type FormatCountry } from '@pixel-scientists/domain/platform';
import { organisationName, peopleByIds } from '@pixel-scientists/party/server';

import type { InteractionInput } from '../../contracts/index.ts';
import type { CrmContext, CrmDependencies, Tx } from '../context.ts';

const kinds: Readonly<Record<string, string>> = {
  note: 'Note',
  call: 'Call',
  meeting: 'Meeting',
  email: 'Email',
};

export function interactionProposal<Context extends CrmContext>(
  deps: Pick<CrmDependencies, 'notFound' | 'parties'> & {
    readonly timeZone: (tx: Tx, context: Context) => Promise<string>;
    /** Whose date formats the funder uses. */
    readonly formats: (tx: Tx) => Promise<FormatCountry>;
  },
): Proposable<Tx, Context, { readonly partyId: string }, InteractionInput, InteractionInput> {
  return {
    async read({ tx, params: { partyId } }) {
      const [party] = await deps.parties.facts(tx, [partyId]);
      if (party === undefined || party.status === 'merged' || party.status === 'erased') {
        throw deps.notFound();
      }
      const name =
        party.kind === 'person'
          ? (await peopleByIds(tx, [partyId])).get(partyId)?.name
          : await organisationName(tx, partyId);
      const plural = party.kind === 'person' ? 'people' : 'organisations';
      return {
        record: {
          id: partyId,
          label: name ?? 'A record with no name',
          path: `/crm/${plural}/${partyId}`,
          partyId,
        },
        now: { kind: null, occurredAt: null, summary: null },
      };
    },
    body: (_now, change) => change,
    async words({ tx, context, values }) {
      const { kind, occurredAt } = values;
      const moment = async (iso: string) => {
        const zone = await deps.timeZone(tx, context);
        const { day, time } = momentWords(new Date(iso), zone, await deps.formats(tx), true);
        return `${day} at ${time}`;
      };
      return {
        ...(typeof kind === 'string' ? { kind: kinds[kind] ?? kind } : {}),
        ...(typeof occurredAt === 'string' ? { occurredAt: await moment(occurredAt) } : {}),
      };
    },
  };
}
