// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation or a person staff add by hand (issue 282). Before adding,
// the screen asks which records are like the new one: party's own signals
// (ADR 0025), with each record's name and never the values that matched. A
// suggestion only; nothing is stored, linked or flagged, and people in the
// answer write `crm.duplicate.viewed`. Adding runs party's staff create under
// `crm.records.manage`, which party checks against the member again, and
// writes party's created action with the fields set, as an import does.

import type {
  DuplicateCandidate,
  DuplicateSignal,
  NewParty,
  NewPartyPermission,
} from '@pixel-scientists/party/contracts';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type { SimilarRecord } from '../contracts/index.ts';
import type { Args, CrmDependencies, Tx } from './context.ts';
import { createdFields } from './import/confirm.ts';

/** Party's new-record contract, as the platform passes it in. */
export interface NewRecordParties {
  duplicates(tx: Tx, party: NewParty): Promise<readonly DuplicateCandidate[]>;
  create(
    tx: Tx,
    party: NewParty,
    by: {
      readonly membershipId: string;
      readonly permission?: NewPartyPermission;
      readonly clientId?: string;
    },
  ): Promise<string>;
}

/** The most similar records the screen shows. */
const SHOWN = 10;

/** How strongly each signal says two records are one, strongest first. */
const strength: readonly DuplicateSignal[] = [
  'verified_identifier',
  'claimed_identifier',
  'email',
  'name_and_postcode',
  'name_and_organisation',
  'name',
];

const strongest = (signals: readonly DuplicateSignal[]) =>
  Math.min(...signals.map((signal) => strength.indexOf(signal)));

const plain = (text: string) => text.trim().toLocaleLowerCase(LANGUAGE);

/** The name staff typed for the new record, as its label would read. */
function typedLabel(party: NewParty): string {
  if (party.kind === 'organisation') return party.input.name;
  return `${party.input.givenName} ${party.input.familyName}`;
}

export function crmNewRecordHandlers(deps: CrmDependencies, parties: NewRecordParties) {
  async function labelOf(tx: Tx, kind: NewParty['kind'], id: string): Promise<string> {
    const values = await deps.parties.values(tx, kind, id);
    if (kind === 'organisation') return values.get('organisation.name') ?? '';
    const name = [values.get('person.given_name'), values.get('person.family_name')]
      .filter((part) => part !== null && part !== undefined && part !== '')
      .join(' ');
    return name === '' ? (values.get('person.email') ?? '') : name;
  }

  async function findSimilarRecords({
    tx,
    context,
    input,
  }: Args<{ body: NewParty }>): Promise<{ similar: SimilarRecord[] }> {
    // Named in a bounded handful, strongest first, so a common name costs little.
    const candidates = [...(await parties.duplicates(tx, input.body))]
      .sort((a, b) => strongest(a.signals) - strongest(b.signals))
      .slice(0, SHOWN * 3);
    const facts = new Map(
      (
        await deps.parties.facts(
          tx,
          candidates.map(({ partyId }) => partyId),
        )
      ).map((party) => [party.id, party]),
    );
    const similar: SimilarRecord[] = [];
    for (const { partyId, signals } of candidates) {
      const party = facts.get(partyId);
      if (party === undefined) continue;
      similar.push({
        id: partyId,
        kind: party.kind,
        label: await labelOf(tx, party.kind, partyId),
        signals: [...signals],
      });
    }
    // Strongest signal first; among equals, a record with the very name typed.
    const typed = plain(typedLabel(input.body));
    const exact = (record: SimilarRecord) => (plain(record.label) === typed ? 0 : 1);
    similar.sort((a, b) => strongest(a.signals) - strongest(b.signals) || exact(a) - exact(b));
    similar.splice(SHOWN);
    for (const { id } of similar.filter(({ kind }) => kind === 'person')) {
      await context.audit.read({
        action: 'crm.duplicate.viewed',
        entityId: id,
        subjectPartyId: id,
      });
    }
    return { similar };
  }

  async function addRecord({
    tx,
    context,
    input,
  }: Args<{ body: NewParty }>): Promise<{ id: string; kind: NewParty['kind'] }> {
    const party = input.body;
    const { client } = context.session;
    const id = await parties.create(tx, party, {
      membershipId: context.membership.id,
      permission: 'crm.records.manage',
      ...(client === undefined ? {} : { clientId: client.id }),
    });
    await context.audit.record({
      action: `party.${party.kind}.created`,
      entityId: id,
      subjectPartyId: id,
      changes: createdFields(party),
    });
    return { id, kind: party.kind };
  }

  /** What a replay of `addRecord` answers: the record's id and kind. */
  async function replayRecord({ tx, id }: { tx: Tx; id: string }) {
    const [party] = await deps.parties.facts(tx, [id]);
    if (party === undefined) throw deps.notFound();
    return { id, kind: party.kind };
  }

  return { findSimilarRecords, addRecord, replayRecord };
}
