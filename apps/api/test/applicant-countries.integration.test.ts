// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries an applicant gives, through the whole API against the test
// database, as app_api: only where the round asks for them, only while the
// application is a draft, only their own, and required at submission where
// the round says so. Staff then read the same countries.

import { randomUUID } from 'node:crypto';

import { countryMessages } from '@pixel-scientists/grants/contracts';
import type {
  ApplicantCountries,
  Application,
  Round,
  SubmissionCountries,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi('41197');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const countriesPath = (id: string) => t.path(id, '/countries');

async function draftIn(countriesRequest?: 'none' | 'optional' | 'required') {
  const open = await t.openRound(t.managerA, undefined, {
    round: countriesRequest === undefined ? {} : { countriesRequest },
  });
  return { open, draft: await t.aDraft(t.ann, open.round.id) };
}

describe("a round's countries request", () => {
  it('is none unless set, is kept by a save that leaves it out, and refuses another value', async () => {
    const { open } = await draftIn();
    expect(open.round.countriesRequest).toBe('none');

    const path = `/console/rounds/${open.round.id}`;
    const { round } = open;
    const body = {
      title: round.title,
      opensAt: round.opensAt,
      closesAt: round.closesAt,
      budget: round.budget,
      awardMinimum: round.awardMinimum,
      awardMaximum: round.awardMaximum,
      latePolicy: round.latePolicy,
    };
    const asked = await answer<Round>(
      t.send(t.managerA, 'PUT', path, { ...body, countriesRequest: 'optional' }),
    );
    expect(asked.countriesRequest).toBe('optional');
    expect((await answer<Round>(t.send(t.managerA, 'PUT', path, body))).countriesRequest).toBe(
      'optional',
    );
    const response = await t.send(t.managerA, 'PUT', path, { ...body, countriesRequest: 'yes' });
    expect(response.statusCode).toBe(400);
  });
});

describe("an applicant's countries", () => {
  it('are not asked for unless the round asks, and nothing can be saved', async () => {
    const { draft } = await draftIn();
    expect(draft.countries).toEqual({ request: 'none', work: 0, benefit: 0 });
    expect(await answer<ApplicantCountries>(t.send(t.ann, 'GET', countriesPath(draft.id)))).toEqual(
      {
        request: 'none',
        canChange: false,
        work: [],
        benefit: [],
        updatedAt: expect.any(String) as string,
      },
    );
    const response = await t.send(t.ann, 'PUT', countriesPath(draft.id), {
      work: ['KE'],
      benefit: [],
    });
    expect(response.statusCode).toBe(409);
    expect(response.json<Problem>().detail).toBe(countryMessages.notAsked);
  });

  it('are replaced whole while a draft, in the order given', async () => {
    const { draft } = await draftIn('optional');
    await answer(t.send(t.ann, 'PUT', countriesPath(draft.id), { work: ['GB'], benefit: ['GB'] }));
    const saved = await answer<ApplicantCountries>(
      t.send(t.ann, 'PUT', countriesPath(draft.id), { work: ['UG', 'KE'], benefit: ['KE'] }),
    );
    expect(saved).toEqual({
      request: 'optional',
      canChange: true,
      work: ['UG', 'KE'],
      benefit: ['KE'],
      updatedAt: expect.any(String) as string,
    });
    await expectOlderCopyRefused(t, {
      member: t.ann,
      url: countriesPath(draft.id),
      bodies: [
        { work: [], benefit: [] },
        { work: ['UG', 'KE'], benefit: ['KE'] },
      ],
    });
    const read = await answer<Application>(t.send(t.ann, 'GET', t.path(draft.id)));
    expect(read.countries).toEqual({ request: 'optional', work: 2, benefit: 1 });
  });

  it('refuses a country that is not on the list, or one listed twice', async () => {
    const { draft } = await draftIn('optional');
    const unknown = await t.send(t.ann, 'PUT', countriesPath(draft.id), {
      work: ['XX'],
      benefit: [],
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<Problem>().errors).toEqual([
      { field: 'body.work.0', message: countryMessages.unknown },
    ]);
    const twice = await t.send(t.ann, 'PUT', countriesPath(draft.id), {
      work: [],
      benefit: ['KE', 'KE'],
    });
    expect(twice.statusCode).toBe(400);
  });

  it("are not there for another applicant, or for a member of another funder's portal", async () => {
    const { draft } = await draftIn('optional');
    const nowhere = countriesPath(randomUUID());
    const body = { work: ['KE'], benefit: [] };
    for (const other of [t.ben, t.cat]) {
      expectLooksMissing(
        await t.send(other, 'GET', countriesPath(draft.id)),
        await t.send(other, 'GET', nowhere),
      );
      expectLooksMissing(
        await t.send(other, 'PUT', countriesPath(draft.id), body),
        await t.send(other, 'PUT', nowhere, body),
      );
    }
    expect(
      await answer<ApplicantCountries>(t.send(t.ann, 'GET', countriesPath(draft.id))),
    ).toMatchObject({ work: [], benefit: [] });
  });

  it('hold up submission where the round requires them, until each list has one', async () => {
    const optional = await draftIn('optional');
    const ready = await t.saved(t.ann, optional.draft, complete);
    await answer(t.send(t.ann, 'POST', t.path(ready.id, '/eligibility-check')));
    await answer(t.submit(t.ann, ready));

    const required = await draftIn('required');
    const filled = await t.saved(t.ann, required.draft, complete);
    await answer(t.send(t.ann, 'POST', t.path(filled.id, '/eligibility-check')));
    await answer(t.send(t.ann, 'PUT', countriesPath(filled.id), { work: ['KE'], benefit: [] }));
    const refused = await t.submit(t.ann, filled);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().errors).toEqual([
      { field: 'countries', message: countryMessages.required },
    ]);

    await answer(
      t.send(t.ann, 'PUT', countriesPath(filled.id), { work: ['KE'], benefit: ['KE', 'TZ'] }),
    );
    await answer(t.submit(t.ann, filled));

    const after = await answer<ApplicantCountries>(t.send(t.ann, 'GET', countriesPath(filled.id)));
    expect(after.canChange).toBe(false);
    const change = await t.send(t.ann, 'PUT', countriesPath(filled.id), {
      work: [],
      benefit: [],
    });
    expect(change.statusCode).toBe(409);
    expect(change.json<Problem>().detail).toBe(countryMessages.fixed);

    expect(
      await answer<SubmissionCountries>(
        t.send(t.managerA, 'GET', `/console/submissions/${filled.id}/countries`),
      ),
    ).toMatchObject({ work: ['KE'], benefit: ['KE', 'TZ'] });
  });
});
