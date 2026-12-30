// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agreements that take two signatures (migration 0540), and payments seen
// leaving the bank (migration 0541).
//
// The foundation asks for two people from every group. Brantmoor Digital
// Den's agreement was signed by Jordan Heslop and by its chair, so both names
// are on the grant and in the portal. Edderby Growers waited most of the year
// for the surgery to say yes to the raised beds, so their agreement went out
// this month: it has one signature and waits for the other. That is Mark
// Hedley's to give, whom a visitor can sign in as, so they can finish it.
//
// Payments' clerk has matched the bank's statement up to the last payment run
// but one. The last run is still to do.

import { randomUUID } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { addPerson, personEmail } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface CoSigned {
  readonly organisation: string;
  readonly programme: string;
  /** The applicant's own role, as they gave it when they signed. */
  readonly role: string;
  /** Days from seeding it was offered, where that was long after the award. */
  readonly offered?: number;
  readonly second: {
    readonly name: readonly [givenName: string, familyName: string];
    readonly role: string;
    readonly signed: boolean;
  };
}

const CO_SIGNED: readonly CoSigned[] = [
  {
    organisation: 'Brantmoor Digital Den',
    programme: 'Digital Inclusion Fund',
    role: 'Coordinator',
    second: { name: ['Maureen', 'Thirlwell'], role: 'Chair of trustees', signed: true },
  },
  {
    organisation: 'Edderby Growers',
    programme: 'Harbour Community Pot',
    role: 'Secretary',
    offered: -9,
    second: { name: ['Mark', 'Hedley'], role: 'Treasurer', signed: false },
  },
];

export async function writeCoSigned(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const manager = writer.member('programme_manager');
  await insert('grants.agreement_setting', {
    tenant_id: tenantId,
    signatures_needed: 2,
    updated_by: manager,
  });
  for (const { organisation, programme, role, offered, second } of CO_SIGNED) {
    const { rows } = await client.query<{
      application: string;
      party: string;
      agreement: string;
      person: string;
      membership: string;
      offered_at: Date;
      award: number;
    }>(
      `SELECT a.id AS application, o.id AS party, g.id AS agreement, pe.id AS person,
              m.id AS membership, g.offered_at, d.amount_minor::float8 AS award
         FROM grants.agreement g
         JOIN grants.decision d ON d.tenant_id = g.tenant_id AND d.application_id = g.application_id
         JOIN grants.application a ON a.tenant_id = g.tenant_id AND a.id = g.application_id
         JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
         JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
         JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
         JOIN party.person pe ON pe.tenant_id = a.tenant_id AND pe.id = a.applicant_person_id
         JOIN app.membership m ON m.tenant_id = a.tenant_id AND m.user_id = pe.user_id
        WHERE g.tenant_id = $1 AND o.name = $2 AND p.title = $3 AND g.state = 'accepted'
        LIMIT 1`,
      [tenantId, organisation, programme],
    );
    const found = rows[0];
    if (found === undefined) throw new Error(`${organisation} has accepted no agreement.`);
    const email = personEmail(tenant, 'applicants', second.name);
    const { rows: here } = await client.query<{ id: string }>(
      `SELECT id FROM party.person WHERE tenant_id = $1 AND email = $2 LIMIT 1`,
      [tenantId, email],
    );
    const person = here[0]?.id ?? (await addPerson(writer, second.name, email));
    await insert('party.relationship', {
      tenant_id: tenantId,
      type: 'contact_for',
      subject_id: person,
      subject_kind: 'person',
      object_id: found.party,
      object_kind: 'organisation',
    });
    await insert('grants.application_colleague', {
      tenant_id: tenantId,
      application_id: found.application,
      person_id: person,
      may_submit: true,
      invited_by: found.membership,
    });
    const offeredAt =
      offered === undefined ? found.offered_at : new Date(Date.now() + offered * DAY - 2 * HOUR);
    const first = new Date(offeredAt.getTime() + 30 * HOUR);
    if (!second.signed) {
      // Paid a month from now, once it is signed.
      await insert('grants.payment', {
        tenant_id: tenantId,
        application_id: found.application,
        due_on: new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10),
        amount_minor: found.award,
        basis: 'liability',
        condition: '',
        position: 1,
        created_by: manager,
      });
      // Nothing has started, and the year runs from when the beds can go in.
      await client.query(
        `UPDATE grants.grant_dates
            SET starts_on = current_date + 34, ends_on = current_date + 398, started_on = NULL
          WHERE tenant_id = $1 AND application_id = $2`,
        [tenantId, found.application],
      );
    }
    const last = new Date(first.getTime() + 2 * DAY + 3 * HOUR);
    await backdated(
      client,
      [
        ['grants.agreement', 'check_agreement_change'],
        ['grants.agreement', 'set_updated_at'],
        ['grants.agreement_signature', 'check_agreement_signature'],
      ],
      async () => {
        await client.query(
          `UPDATE grants.agreement
              SET signatures_needed = 2, offer = 1, state = $2, accepted_at = $3, updated_at = $4,
                  offered_at = $5,
                  agreed = CASE WHEN $2 = 'accepted' THEN grants.agreement_says(id)
                    || jsonb_build_object('held', grants.agreement_holds(id)) END
            WHERE id = $1`,
          [
            found.agreement,
            second.signed ? 'accepted' : 'offered',
            second.signed ? last : null,
            second.signed ? last : first,
            offeredAt,
          ],
        );
        for (const [signer, as, at] of [
          [found.person, role, first],
          ...(second.signed ? ([[person, second.role, last]] as const) : []),
        ] as const) {
          await client.query(
            `INSERT INTO grants.agreement_signature
               (tenant_id, id, agreement_id, offer, person_id, signer_name, role, agreed_sha256,
                signed_at)
             SELECT $1, $2, $3, 1, p.id, concat_ws(' ', p.given_name, p.family_name), $5,
                    grants.agreement_digest($3), $6
               FROM party.person p WHERE p.tenant_id = $1 AND p.id = $4`,
            [tenantId, randomUUID(), found.agreement, signer, as, at],
          );
        }
      },
    );
    if (!second.signed) {
      // Still under offer: nothing is awarded until everybody has signed.
      await client.query(
        `DELETE FROM grants.grant_status
          WHERE tenant_id = $1 AND application_id = $2 AND status = 'awarded'`,
        [tenantId, found.application],
      );
    }
  }
}

export async function writeBankMatches(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  const clerk = await holder(writer, 'payments_preparer');
  const { rows } = await client.query<{
    run: string;
    paid_on: string;
    request: string;
    minor: number;
    currency: string;
  }>(
    `SELECT r.id AS run, r.paid_on::text AS paid_on, i.request_id AS request,
            i.amount_minor::float8 AS minor, i.currency
       FROM finance.payment_run r
       JOIN finance.payment_run_item i ON i.tenant_id = r.tenant_id AND i.run_id = r.id
      WHERE r.tenant_id = $1 AND r.status = 'paid'
      ORDER BY r.paid_on, i.amount_minor DESC, i.request_id`,
    [tenantId],
  );
  const runs = [...Map.groupBy(rows, ({ run }) => run).values()].slice(0, -1);
  await backdated(client, [['finance.bank_line', 'check_bank_line']], async () => {
    for (const [index, payments] of runs.entries()) {
      // The bank took one early run as a single sum, and the rest payment by payment.
      const lines = index === 2 ? [payments] : payments.map((payment) => [payment]);
      for (const [turn, line] of lines.entries()) {
        const [head] = line;
        if (head === undefined) continue;
        const id = randomUUID();
        const paid = new Date(`${head.paid_on}T00:00:00Z`);
        const now = Date.now();
        await client.query(
          `INSERT INTO finance.bank_line
             (tenant_id, id, left_on, amount_minor, currency, matched_by, matched_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            tenantId,
            id,
            head.paid_on,
            line.reduce((sum, { minor }) => sum + minor, 0),
            head.currency,
            clerk,
            new Date(Math.min(paid.getTime() + 6 * DAY + 10 * HOUR + turn * 40_000, now - HOUR)),
          ],
        );
        await client.query(
          `INSERT INTO finance.bank_line_payment (tenant_id, line_id, payment_request_id)
           SELECT $1, $2, unnest($3::uuid[])`,
          [tenantId, id, line.map(({ request }) => request)],
        );
      }
    }
  });
}
