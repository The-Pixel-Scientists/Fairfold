// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's link to a mailing service (ADR 0131). It is linked to
// the practice service, which calls nowhere, and has sent it everyone who
// agreed to hear about future funding, with the contacts of small groups on
// the coast tagged apart. One address bounced, and somebody who has since
// said no was unsubscribed. The worker's hourly look carries on from here.
//
// The ids are made as modules/engage/src/server/mailing-service/practice.ts
// makes them, so the worker finds each person it sent.

import { createHash } from 'node:crypto';

import { insertRows } from '../../bulk.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const PURPOSE = 'future_funding';
const SEGMENT = 'Small organisations on the coast';

const idOf = (email: string) =>
  `practice-${createHash('md5').update(email.trim().toLowerCase(), 'utf8').digest('hex')}`;

/** Run last: it sends everyone the rest of the demo has agree. */
export async function writeMailingService(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const now = Date.now();
  const linked = new Date(now - 45 * DAY);
  const tagged = new Date(now - 20 * DAY);
  const synced = new Date(now - 40 * 60_000);

  const { rows: people } = await client.query<{
    id: string;
    email: string;
    state: string;
    coast: boolean;
  }>(
    `SELECT DISTINCT ON (p.email) p.id, p.email, c.state,
            EXISTS (SELECT FROM party.relationship r
                      JOIN party.organisation o ON o.tenant_id = r.tenant_id AND o.id = r.object_id
                     WHERE r.tenant_id = p.tenant_id AND r.subject_id = p.id
                       AND r.type = 'contact_for' AND r.ends_on IS NULL
                       AND o.custom @> '{"region": "coast", "income_band": "small"}') AS coast
       FROM party.person p
       JOIN party.party y ON y.tenant_id = p.tenant_id AND y.id = p.id AND y.status = 'active'
       JOIN party.current_consent c ON c.tenant_id = p.tenant_id AND c.person_id = p.id
      WHERE p.tenant_id = $1 AND c.purpose = $2 AND c.channel = 'email' AND p.email IS NOT NULL
        AND (c.state = 'given' OR c.recorded_at > $3)
      ORDER BY p.email, p.id`,
    [tenantId, PURPOSE, linked],
  );
  const { rows: segments } = await client.query<{ id: string }>(
    'SELECT id FROM crm.segment WHERE tenant_id = $1 AND name = $2',
    [tenantId, SEGMENT],
  );
  const agreed = people.filter(({ state }) => state === 'given');
  const segment = segments[0]?.id;
  if (agreed.length < 3 || segment === undefined) {
    throw new Error('The demo funder has nobody to send to a mailing service.');
  }

  await backdated(
    client,
    [
      ['engage.service_link', 'set_created_at'],
      ['engage.service_link', 'set_updated_at'],
      ['engage.service_share', 'set_created_at'],
      ['engage.service_person', 'set_created_at'],
      ['engage.service_person', 'set_updated_at'],
    ],
    async () => {
      const link = await insert('engage.service_link', {
        tenant_id: tenantId,
        service: 'practice',
        account_name: 'Practice account',
        audiences: JSON.stringify([
          { id: 'practice-newsletter', name: 'Newsletter', people: 0 },
          { id: 'practice-supporters', name: 'Supporters', people: 0 },
        ]),
        audience_id: 'practice-newsletter',
        audience_name: 'Newsletter',
        purpose: PURPOSE,
        status: 'working',
        read_to: synced,
        synced_at: synced,
        created_at: linked,
        created_by: manager,
        updated_at: linked,
        updated_by: manager,
      });
      const share = (values: Readonly<Record<string, unknown>>) =>
        insert('engage.service_share', {
          tenant_id: tenantId,
          link_id: link,
          created_by: manager,
          ...values,
        });
      const everyone = await share({
        audience_kind: 'everyone',
        tag: 'Funding news',
        created_at: linked,
      });
      const coast = await share({
        audience_kind: 'segment',
        audience_id: segment,
        tag: 'Small groups on the coast',
        created_at: tagged,
      });
      await insertRows(
        client,
        'engage.service_person',
        people.map((person, index) => {
          const [state, tags] =
            person.state !== 'given'
              ? ['stopped', []]
              : person === agreed[1]
                ? ['bounced', []]
                : ['sent', [everyone, ...(person.coast ? [coast] : [])]];
          return {
            tenant_id: tenantId,
            link_id: link,
            person_id: person.id,
            external_id: idOf(person.email),
            state,
            share_ids: tags,
            wanted_ids: tags,
            sent_at: new Date(linked.getTime() + index * 1000),
            checked_at: synced,
            created_at: linked,
            updated_at: state === 'sent' ? tagged : new Date(now - 8 * DAY),
          };
        }),
        {},
      );
    },
  );
}
