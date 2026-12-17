// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Individuals apply as themselves (#209), through the whole API against the
// test database, as app_api: a round for individuals takes applications in
// the applicant's own name, with a host organisation when the round asks
// for one, staff read the person as the applicant, a decision goes to them,
// the 360Giving file names no one, and who applies cannot change once
// applications have started.

import { entryMessages, startRefusals } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete } from './applications-api.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41489');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Started {
  id: string;
  answersVersion: number;
  appliesAs?: string;
  organisation: { id: string; name: string };
}

const setEntry = (roundId: string, body: object) =>
  t.send(t.managerA, 'PUT', `/console/rounds/${roundId}/entry`, {
    access: 'open',
    interestRoundId: null,
    reapplyAfterMonths: null,
    ...body,
  });

async function individualsRound(host: 'none' | 'optional' | 'required') {
  const { round } = await t.openRound();
  await answer(setEntry(round.id, { applicants: 'individuals', host }));
  return round.id;
}

const start = (roundId: string, body: object, member = t.ann) =>
  t.send(member, 'POST', t.startPath(roundId), body);

describe('a round for individuals', () => {
  it('takes an application in the applicant’s own name, which staff read as the person', async () => {
    const roundId = await individualsRound('none');
    const round = await answer<{ applicants?: string; host?: string }>(
      t.send(t.ann, 'GET', `/portal/rounds/${roundId}`),
    );
    expect(round).toMatchObject({ applicants: 'individuals', host: 'none' });

    const organisationId = await t.organisationOf(t.ann, 'Not The Applicant Ltd');
    const asOrganisation = await start(roundId, { organisationId });
    expect(asOrganisation.statusCode).toBe(400);
    expect(asOrganisation.json<Problem>().detail).toBe(startRefusals.asYourself);
    const withHost = await start(roundId, { hostOrganisationId: organisationId });
    expect(withHost.statusCode).toBe(400);
    expect(withHost.json<Problem>().detail).toBe(startRefusals.noHost);

    await t.personOf(t.ann, 'Ann', 'ann@example.org');
    const draft = await answer<Started>(start(roundId, {}), 201);
    expect(draft.appliesAs).toBe('individual');
    const stored = await t.rows<{
      organisation_id: string | null;
      applicant_kind: string;
      host_organisation_id: string | null;
    }>(
      'SELECT organisation_id, applicant_kind, host_organisation_id FROM grants.application WHERE id = $1',
      [draft.id],
    );
    expect(stored).toEqual([
      { organisation_id: null, applicant_kind: 'individual', host_organisation_id: null },
    ]);

    const again = await start(roundId, {});
    expect(again.statusCode).toBe(409);

    // Who applies is fixed once an application has started.
    const change = await setEntry(roundId, { applicants: 'organisations', host: 'none' });
    expect(change.statusCode).toBe(409);
    expect(change.json<Problem>().detail).toBe(entryMessages.applicantsFixed);

    const saved = await t.saved(t.ann, draft as never, complete);
    await answer(t.submit(t.ann, saved));

    const submission = await answer<{
      applicantKind?: string;
      organisation: { name: string; legalForm: string };
      host?: unknown;
    }>(t.send(t.managerA, 'GET', `/console/submissions/${draft.id}`));
    expect(submission).toMatchObject({
      applicantKind: 'individual',
      organisation: { legalForm: 'individual' },
      host: null,
    });
    expect(submission.organisation.name).toContain('Ann');

    const list = await answer<{
      submissions: { id: string; organisation: { name: string }; applicantKind?: string }[];
    }>(t.send(t.managerA, 'GET', `/console/submissions?roundId=${roundId}`));
    expect(list.submissions.find(({ id }) => id === draft.id)).toMatchObject({
      applicantKind: 'individual',
    });

    await t.recorded(draft.id, accepted(2_000));
    await answer(t.release(roundId));
    const mine = await answer<{ applications: { id: string; appliesAs?: string }[] }>(
      t.send(t.ann, 'GET', '/portal/applications'),
    );
    expect(mine.applications.find(({ id }) => id === draft.id)?.appliesAs).toBe('individual');
  });

  it('asks for a host organisation, one of the applicant’s own, when the round requires one', async () => {
    const roundId = await individualsRound('required');
    const none = await start(roundId, {}, t.ben);
    expect(none.statusCode).toBe(400);
    expect(none.json<Problem>().detail).toBe(entryMessages.hostRequired);

    // An organisation the applicant is no contact for reads as missing.
    const someoneElses = await t.organisationOf(t.cat, 'Elsewhere University');
    expect((await start(roundId, { hostOrganisationId: someoneElses }, t.ben)).statusCode).toBe(
      404,
    );

    const hostId = await t.organisationOf(t.ben, 'Northfield Institute');
    const draft = await answer<Started>(start(roundId, { hostOrganisationId: hostId }, t.ben), 201);
    const saved = await t.saved(t.ben, draft as never, complete);
    await answer(t.submit(t.ben, saved));
    const submission = await answer<{ host?: { id: string; name: string } | null }>(
      t.send(t.managerA, 'GET', `/console/submissions/${draft.id}`),
    );
    expect(submission.host).toMatchObject({ id: hostId, name: 'Northfield Institute' });
  });

  it('is open to everyone: a round for individuals cannot be by invitation', async () => {
    const { round } = await t.openRound();
    const refused = await setEntry(round.id, { access: 'invited', applicants: 'individuals' });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ errors: { field: string }[] }>().errors).toEqual([
      expect.objectContaining({ field: 'body.access' }),
    ]);
  });
});
