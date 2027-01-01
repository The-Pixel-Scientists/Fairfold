// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy screens in a real browser, with the API's answers stubbed
// (privacy-api.ts) and synthetic people only: the request list and its clock
// in words, recording a request, the clock actions, export and erasure with
// step-up, the breach log and its 72-hour clock under a fixed clock, the DPIA
// register, records of processing and the consent audit. The `@a11y` specs
// run axe over each screen and dialog.

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { problem } from './auth-api.ts';
import type { Handler } from './auth-api.ts';
import { expectNoViolations } from './auth-axe.ts';
import {
  TODAY,
  breach,
  dpia,
  hold,
  listedHold,
  person,
  permissions,
  requests,
  rightsRequest,
  sentWith,
  STEP_UP_NEEDED,
  stubPrivacy,
  uid,
} from './privacy-api.ts';
import { confirmItsYou, h1 } from './team-steps.ts';

const HOME = '/northfield/privacy';
/** The request list; the overview is the landing page. */
const REQUESTS = `${HOME}?view=requests`;
const screen = (view: string, id: string) => `${HOME}?view=${view}&id=${id}`;
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const ok = (body: unknown): Handler => ({ status: 200, body });

/** Each screen loads its code when first opened, which a busy machine can slow past five seconds. */
const slow = { timeout: 15_000 };

async function fixClock(page: Page, time = TODAY) {
  await page.clock.install({ time: new Date(time) });
}

/** The platform search, which finds one person. */
const findsThePerson: Record<string, Handler> = {
  'POST /console/party-search': ok({
    audience: 'staff',
    groups: [
      {
        module: 'party',
        results: [
          {
            kind: 'party.person',
            id: person.id,
            label: 'Sam Taylor',
          },
        ],
        more: false,
      },
    ],
  }),
};

async function choosePerson(form: Locator) {
  await form.getByRole('combobox', { name: 'Person' }).fill('Sam');
  await form.getByRole('option', { name: /Sam Taylor/ }).click();
  await expect(form.getByText('Person: Sam Taylor')).toBeVisible();
}

test.describe('rights requests and the clock', () => {
  test('lists requests with each clock status in words, and filters them', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(REQUESTS);

    await expect(h1(page, 'Data protection requests')).toBeVisible(slow);
    await expect(page.getByText('Due 12 January 2027 (8 days left)')).toBeVisible();
    await expect(page.getByText('Overdue by 3 days')).toBeVisible();
    await expect(
      page.getByText('Clock stopped: the due date is not known until it restarts'),
    ).toBeVisible();
    await expect(page.getByText('Extended to 12 March 2027')).toBeVisible();
    await expect(page.getByRole('row', { name: /Objection/ })).toContainText('Closed');

    const [filtered] = await Promise.all([
      page.waitForRequest((request) => request.url().includes('kind=erasure')),
      page.getByLabel('Kind').selectOption('erasure'),
    ]);
    expect(filtered.url()).toContain('/rights-requests?kind=erasure');
  });

  test('says what to do when there are no requests', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      { 'GET /console/rights-requests': ok({ requests: [], nextCursor: null }) },
    );
    await page.goto(REQUESTS);

    await expect(page.getByRole('heading', { name: 'No requests yet' })).toBeVisible(slow);
    await expect(page.getByText(/record it here to start the clock/)).toBeVisible();
  });

  test('records a request with only the contract fields', async ({ page }) => {
    const stub = await stubPrivacy(
      page,
      {},
      {
        'POST /console/rights-requests': { status: 201, body: rightsRequest(10) },
        ...findsThePerson,
      },
    );
    await page.goto(REQUESTS);
    await page.getByRole('button', { name: 'Record request' }).first().click();

    const form = dialog(page, 'Record request');
    await choosePerson(form);
    await form.getByLabel('Summary').fill('Asked for a copy of their data.');
    await form.getByRole('button', { name: 'Record request' }).click();
    await expect(form).toBeHidden();

    const body = sentWith(stub, 'POST /console/rights-requests')?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      'channel',
      'identityCheck',
      'kind',
      'personId',
      'receivedAt',
      'summary',
    ]);
    expect(body).toMatchObject({
      personId: person.id,
      kind: 'access',
      channel: 'email',
      identityCheck: 'not_started',
    });
  });

  test('stops and restarts the clock, each with a reason', async ({ page }) => {
    await fixClock(page);
    let current = requests[0];
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(1)}`]: () => ({ status: 200, body: current }),
        [`POST /console/rights-requests/${uid(1)}/pause`]: () => {
          current = rightsRequest(1, {
            clock: { state: 'paused', dueOn: null },
            clockEvents: [
              {
                kind: 'paused',
                on: '2027-01-04',
                reason: 'identity_proof',
                membershipId: uid(2),
                recordedAt: '2027-01-04T10:00:00.000Z',
              },
            ],
          });
          return { status: 200, body: current };
        },
        [`POST /console/rights-requests/${uid(1)}/resume`]: () => {
          current = rightsRequest(1, { clock: { state: 'running', dueOn: '2027-01-15' } });
          return { status: 200, body: current };
        },
      },
    );
    await page.goto(screen('request', uid(1)));
    await expect(h1(page, 'Access request')).toBeVisible(slow);

    await page.getByRole('button', { name: 'Stop the clock' }).click();
    await dialog(page, 'Stop the clock').getByRole('button', { name: 'Stop the clock' }).click();
    await expect(
      page.getByText('Clock stopped on 4 January 2027: waiting for proof of identity'),
    ).toBeVisible();
    await expect(
      page.getByText('The due date is not known until the clock restarts.'),
    ).toBeVisible();
    expect(sentWith(stub, `POST /console/rights-requests/${uid(1)}/pause`)?.body).toEqual({
      on: '2027-01-04',
      reason: 'identity_proof',
    });

    await page.getByRole('button', { name: 'Restart the clock' }).click();
    await dialog(page, 'Restart the clock')
      .getByRole('button', { name: 'Restart the clock' })
      .click();
    await expect(page.getByText('Due 15 January 2027 (11 days left)')).toBeVisible();
    expect(sentWith(stub, `POST /console/rights-requests/${uid(1)}/resume`)?.body).toEqual({
      on: '2027-01-04',
      reason: 'information_received',
    });
  });

  test('shows the server refusal of a second extension in the error summary', async ({ page }) => {
    const message = 'This request has been extended once already, which is the limit.';
    const stub = await stubPrivacy(
      page,
      {},
      { [`POST /console/rights-requests/${uid(4)}/extension`]: problem(409, message) },
    );
    await page.goto(screen('request', uid(4)));
    await expect(h1(page, 'Portability request')).toBeVisible(slow);

    await page.getByRole('button', { name: 'Extend deadline' }).click();
    const form = dialog(page, 'Extend deadline');
    await form.getByRole('button', { name: 'Extend deadline' }).click();

    await expect(form.getByText(message).first()).toBeVisible();
    expect(sentWith(stub, `POST /console/rights-requests/${uid(4)}/extension`)?.body).toMatchObject(
      {
        months: 1,
        reason: 'complex',
      },
    );
  });
});

test.describe('export and erasure', () => {
  test('exports a person with step-up and an empty body, then offers the file', async ({
    page,
  }) => {
    let started = false;
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(1)}`]: () => ({
          status: 200,
          body: rightsRequest(1, { exportRequestId: started ? uid(700) : null }),
        }),
        [`POST /console/rights-requests/${uid(1)}/export`]: () => {
          if (!stub.recent) return problem(403, STEP_UP_NEEDED);
          started = true;
          return { status: 202, body: { requestId: uid(700) } };
        },
        [`GET /console/rights-requests/${uid(1)}/export`]: ok({
          id: uid(700),
          requestedAt: '2027-01-04T10:00:00.000Z',
          status: 'ready',
          fileId: uid(800),
          expiresAt: '2027-01-11T10:00:00.000Z',
        }),
      },
    );
    await page.goto(screen('request', uid(1)));
    await expect(h1(page, 'Access request')).toBeVisible(slow);
    await expect(page.getByText('Sam Taylor')).toBeVisible();

    await page.getByRole('button', { name: "Export this person's data" }).click();
    const form = dialog(page, "Export this person's data");
    await expect(form).toContainText('everything we hold about Sam Taylor');
    await expect(form).toContainText('including tools that are switched off');
    await form.getByRole('button', { name: "Export this person's data" }).click();
    await confirmItsYou(page, 'correct horse', '123456');

    const link = page.getByRole('link', { name: 'Download for a computer (JSON)' });
    await expect(link).toHaveAttribute('href', new RegExp(`/console/files/${uid(800)}$`));
    await expect(page.getByRole('link', { name: 'Download as a Word document' })).toHaveAttribute(
      'href',
      new RegExp(`/console/files/${uid(800)}/document$`),
    );
    const sends = stub.sent.filter(
      ({ key }) => key === `POST /console/rights-requests/${uid(1)}/export`,
    );
    expect(sends).toHaveLength(2);
    for (const send of sends) expect(send.body).toBeUndefined();
  });

  test('erases a person only after the name is typed and step-up, sending confirm alone', async ({
    page,
  }) => {
    let started = false;
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(2)}`]: () => ({
          status: 200,
          body: rightsRequest(2, {
            kind: 'erasure',
            clock: { state: 'overdue', dueOn: '2027-01-01' },
            erasureRequestId: started ? uid(701) : null,
          }),
        }),
        [`POST /console/rights-requests/${uid(2)}/erasure`]: () => {
          if (!stub.recent) return problem(403, STEP_UP_NEEDED);
          started = true;
          return { status: 202, body: { requestId: uid(701) } };
        },
        [`GET /console/rights-requests/${uid(2)}/erasure`]: ok({
          id: uid(701),
          requestedAt: '2027-01-04T10:00:00.000Z',
          status: 'running',
        }),
      },
    );
    await page.goto(screen('request', uid(2)));
    await expect(h1(page, 'Erasure request')).toBeVisible(slow);
    await expect(page.getByText('Sam Taylor')).toBeVisible();

    // Only an access or portability request can start an export.
    await expect(page.getByRole('button', { name: "Export this person's data" })).toHaveCount(0);
    await page.getByRole('button', { name: "Erase this person's data" }).click();
    const form = dialog(page, "Erase this person's data");
    await expect(form).toContainText('cannot be undone');
    const erase = form.getByRole('button', { name: "Erase Sam Taylor's data" });

    await form.getByLabel(/Type Sam Taylor to confirm/).fill('Sam');
    await erase.click();
    await expect(
      form.getByText('Type Sam Taylor exactly as shown to confirm.').first(),
    ).toBeVisible();
    expect(sentWith(stub, `POST /console/rights-requests/${uid(2)}/erasure`)).toBeUndefined();

    await form.getByLabel(/Type Sam Taylor to confirm/).fill('Sam Taylor');
    await erase.click();
    await confirmItsYou(page, 'correct horse', '123456');

    await expect(page.getByText('The erasure is in progress')).toBeVisible();
    const sends = stub.sent.filter(
      ({ key }) => key === `POST /console/rights-requests/${uid(2)}/erasure`,
    );
    expect(sends).toHaveLength(2);
    for (const send of sends) expect(send.body).toEqual({ confirm: true });
  });

  test('says what the law keeps before an erasure, with the source of each', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(2)}/erasure-preview`]: ok({
          onHold: false,
          kept: [
            {
              basis: 'payment_records',
              table: 'finance.bank_account_version',
              count: 1,
              until: '2033-06-01',
            },
            // Two tables kept for one reason are one line, with the later day.
            {
              basis: 'gift_aid_records',
              table: 'fundraising.claim_line',
              count: 13,
              until: '2031-03-31',
            },
            {
              basis: 'gift_aid_records',
              table: 'fundraising.declaration',
              count: 1,
              until: '2032-03-31',
            },
          ],
        }),
      },
    );
    await page.goto(screen('request', uid(2)));
    const stays = page.getByRole('region', { name: 'What stays' });
    await expect(stays).toContainText(
      'Bank details that money was paid to, until 1 June 2033.',
      slow,
    );
    await expect(stays).toContainText('Charities Act 2011, section 131');
    await expect(stays.getByRole('listitem')).toHaveCount(2);
    await expect(stays).toContainText('Gift Aid declarations, until 31 March 2032.');
    await expect(page.getByRole('button', { name: "Erase this person's data" })).toBeVisible();
  });

  test('offers no erasure while a legal hold is open, and says why', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(2)}/erasure-preview`]: ok({ onHold: true, kept: [] }),
      },
    );
    await page.goto(screen('request', uid(2)));
    await expect(page.getByText('A legal hold stops this erasure')).toBeVisible(slow);
    await expect(page.getByRole('button', { name: "Erase this person's data" })).toHaveCount(0);
  });

  test('offers no erasure to a member without the erasure permission', async ({ page }) => {
    await stubPrivacy(page, {
      permissions: permissions.filter((name) => !name.endsWith('.erase')),
    });
    await page.goto(screen('request', uid(2)));
    await expect(h1(page, 'Erasure request')).toBeVisible(slow);

    await expect(page.getByText('Sam Taylor')).toBeVisible();
    await expect(page.getByRole('button', { name: "Erase this person's data" })).toHaveCount(0);
  });
});

test.describe('breaches and the 72-hour clock', () => {
  test('records a breach and counts down, then says once that the deadline has passed', async ({
    page,
  }) => {
    await fixClock(page, '2026-12-07T15:30:00.000Z');
    let recorded = false;
    const stub = await stubPrivacy(
      page,
      {},
      {
        'GET /console/breaches': () => ({
          status: 200,
          body: {
            breaches: recorded
              ? [
                  {
                    id: uid(300),
                    becameAwareAt: '2026-12-06T15:15:00.000Z',
                    dataCategories: ['contact', 'health'],
                    specialCategory: true,
                    clock: breach().clock,
                    riskLevel: null,
                    icoNeeded: null,
                    icoNotified: false,
                  },
                ]
              : [],
            nextCursor: null,
          },
        }),
        'POST /console/breaches': () => {
          recorded = true;
          return { status: 201, body: breach() };
        },
        [`GET /console/breaches/${uid(300)}`]: ok(breach()),
      },
    );
    await page.goto(`${HOME}?view=breaches`);
    await expect(page.getByRole('heading', { name: 'No breaches recorded' })).toBeVisible(slow);

    await page.getByRole('button', { name: 'Record breach' }).first().click();
    const form = dialog(page, 'Record breach');
    await expect(form).toContainText('Nothing is sent to the ICO');
    await expect(form.getByRole('checkbox', { name: 'Health (special category)' })).toBeVisible();
    await form.getByLabel('What happened').fill('A spreadsheet went to the wrong address.');
    await form.getByRole('checkbox', { name: 'Contact details' }).check();
    await form.getByRole('checkbox', { name: 'Health (special category)' }).check();
    await form.getByRole('button', { name: 'Record breach' }).click();
    await expect(form).toBeHidden();

    expect(sentWith(stub, 'POST /console/breaches')?.body).toMatchObject({
      dataCategories: ['contact', 'health'],
      approximateSubjects: null,
      approximateRecords: null,
    });
    await expect(
      page.getByText('47 hours left to tell the ICO, by 3:15pm on 9 December 2026'),
    ).toBeVisible();

    await page.getByRole('link', { name: /3:15pm on 6 December 2026/ }).click();
    // By its whole name: the list, which stays until this page is ready, has the
    // same countdown and "breaches" in its heading. Were the clock moved while it
    // shows, the breach would open with its deadline passed and nothing to announce.
    await expect(
      page.getByRole('heading', { level: 1, name: 'Breach', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('47 hours left to tell the ICO, by 3:15pm on 9 December 2026'),
    ).toBeVisible();
    await expect(page.locator('[aria-live]').filter({ hasText: 'left to tell' })).toHaveCount(0);
    // All that has been said is which page this is.
    await expect(page.getByRole('status').filter({ hasText: /\S/ })).toHaveText([
      'Navigated to Breach',
    ]);

    await page.clock.fastForward(50 * 3_600_000);
    await expect(page.getByText('ICO deadline passed 2 hours ago')).toBeVisible();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'The 72-hour deadline to tell the ICO has passed.' }),
    ).toHaveCount(1);
  });

  test('changes the details of a breach as more is known, and leaves the clock alone', async ({
    page,
  }) => {
    await fixClock(page, '2026-12-07T15:30:00.000Z');
    const path = `/console/breaches/${uid(300)}`;
    const learned = breach({ approximateSubjects: 40, updatedAt: '2026-12-07T15:30:00.000Z' });
    const stub = await stubPrivacy(
      page,
      {},
      { [`GET ${path}`]: ok(breach()), [`PUT ${path}`]: ok(learned) },
    );
    await page.goto(screen('breach', uid(300)));
    await page.getByRole('button', { name: 'Change details' }).click(slow);
    const form = dialog(page, 'Change details');
    await expect(form.getByLabel('When you became aware')).toHaveCount(0);
    await expect(form.getByRole('checkbox', { name: 'Contact details' })).toBeChecked();
    const people = form.getByLabel('People affected, roughly');
    await expect(people).toHaveValue('12');

    await people.fill('about forty');
    await form.getByRole('button', { name: 'Save details' }).click();
    await expect(
      form.getByRole('link', { name: 'Enter a whole number of 0 or more' }),
    ).toBeVisible();
    expect(sentWith(stub, `PUT ${path}`)).toBeUndefined();

    await people.fill('40');
    const saving = page.waitForRequest((sent) => sent.method() === 'PUT');
    await form.getByRole('button', { name: 'Save details' }).click();
    expect((await saving).headers()['opened-at']).toBe(breach().updatedAt);
    await expect(form).toBeHidden();
    expect(sentWith(stub, `PUT ${path}`)?.body).toEqual({
      discoveredAt: breach().discoveredAt,
      description: breach().description,
      dataCategories: ['contact', 'health'],
      approximateSubjects: 40,
      approximateRecords: 12,
      likelyConsequences: breach().likelyConsequences,
      measuresTaken: breach().measuresTaken,
    });
    await expect(page.getByText('40', { exact: true })).toBeVisible();
  });

  test('refuses a late record of telling the ICO until there is a reason', async ({ page }) => {
    await fixClock(page, '2026-12-10T12:00:00.000Z');
    const reason =
      'The regulator was told more than 72 hours after you became aware. Choose why it was late.';
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET /console/breaches/${uid(300)}`]: ok(breach()),
        [`POST /console/breaches/${uid(300)}/ico-notification`]: (body) => {
          const { lateReason, notifiedAt } = body as {
            lateReason: string | null;
            notifiedAt: string;
          };
          return lateReason === null
            ? problem(400, reason, [{ field: 'body.lateReason', message: reason }])
            : {
                status: 200,
                body: breach({
                  icoNotification: {
                    notifiedAt,
                    reference: 'ICO-2026-0042',
                    lateReason,
                    recordedByMembershipId: uid(2),
                    recordedAt: notifiedAt,
                  },
                }),
              };
        },
      },
    );
    await page.goto(screen('breach', uid(300)));
    await expect(page.getByText('ICO deadline passed')).toBeVisible(slow);

    await page.getByRole('button', { name: 'Record that we told the ICO' }).click();
    const form = dialog(page, 'Record that we told the ICO');
    await expect(form).toContainText('This software has not sent anything');
    await form.getByLabel('ICO reference').fill('ICO-2026-0042');
    await form.getByRole('button', { name: 'Record that we told the ICO' }).click();
    await expect(form.getByText(reason).first()).toBeVisible();

    await form.getByLabel('Why the ICO was told late').selectOption('still_investigating');
    await form.getByRole('button', { name: 'Record that we told the ICO' }).click();
    await expect(form).toBeHidden();
    await expect(page.getByText(/reference ICO-2026-0042/)).toBeVisible();
    expect(
      sentWith(stub, `POST /console/breaches/${uid(300)}/ico-notification`)?.body,
    ).toMatchObject({ reference: 'ICO-2026-0042', lateReason: null });
  });
});

test.describe('DPIAs, records of processing and consent', () => {
  test('creates a DPIA and signs it off, with the signer left to the session', async ({ page }) => {
    let current = dpia();
    const stub = await stubPrivacy(
      page,
      {},
      {
        'GET /console/dpias': ok({ dpias: [], nextCursor: null }),
        'GET /console/processing-activities': ok({ activities: [], nextCursor: null }),
        'POST /console/dpias': { status: 201, body: current },
        [`GET /console/dpias/${uid(400)}`]: () => ({ status: 200, body: current }),
        [`POST /console/dpias/${uid(400)}/sign-off`]: () => {
          current = dpia({
            status: 'signed_off',
            signOff: {
              membershipId: uid(2),
              signedOffAt: '2027-01-04T10:05:00.000Z',
              reviewOn: '2028-01-04',
            },
            updatedAt: '2027-01-04T10:05:00.000Z',
          });
          return { status: 200, body: current };
        },
        [`PUT /console/dpias/${uid(400)}`]: () => ({ status: 200, body: current }),
      },
    );
    await page.goto(`${HOME}?view=dpias`);
    await expect(page.getByRole('heading', { name: 'No DPIAs yet' })).toBeVisible(slow);

    await page.getByRole('link', { name: 'Start DPIA' }).first().click();
    await expect(h1(page, 'New DPIA')).toBeVisible();
    await page.getByLabel('Title').fill('Mailing list move');
    await page
      .getByRole('group', { name: /special category or criminal offence data/ })
      .getByRole('radio', { name: 'Yes' })
      .check();
    await page.getByRole('button', { name: 'Add risk' }).click();
    await page.getByLabel('The risk').fill('Emails could reach the wrong people.');
    await page.getByRole('button', { name: 'Save DPIA' }).click();

    await expect(h1(page, 'Mailing list move')).toBeVisible();
    const body = sentWith(stub, 'POST /console/dpias')?.body as {
      screening: Record<string, string>;
      risks: { id: string }[];
    };
    expect(body.screening).toEqual({ q_special: 'yes' });
    expect(body.risks[0]?.id).toMatch(/^r_[a-z0-9]+$/);
    expect(Object.keys(body).sort()).toEqual([
      'dpoAdvice',
      'processingActivityIds',
      'risks',
      'screening',
      'title',
    ]);

    await page.getByRole('button', { name: 'Sign off DPIA' }).click();
    const form = dialog(page, 'Sign off DPIA');
    await form.getByLabel('Review on').fill('2028-01-04');
    await form.getByRole('button', { name: 'Sign off DPIA' }).click();
    await expect(form).toBeHidden();

    await expect(page.getByText(/Signed off at 10:05am on 4 January 2027/)).toBeVisible();
    expect(sentWith(stub, `POST /console/dpias/${uid(400)}/sign-off`)?.body).toEqual({
      reviewOn: '2028-01-04',
    });

    // A change made next is to the copy that was signed, not to the one before it.
    const saving = page.waitForRequest((sent) => sent.method() === 'PUT');
    await page.getByRole('button', { name: 'Save DPIA' }).click();
    expect((await saving).headers()['opened-at']).toBe('2027-01-04T10:05:00.000Z');
  });

  test('keeps keyboard focus in the risks as they are added and removed', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      { 'GET /console/processing-activities': ok({ activities: [], nextCursor: null }) },
    );
    await page.goto(screen('dpia', 'new'));
    await expect(h1(page, 'New DPIA')).toBeVisible(slow);

    const add = page.getByRole('button', { name: 'Add risk' });
    await add.click();
    await expect(page.getByLabel('The risk')).toBeFocused();
    await add.click();
    await expect(page.getByLabel('The risk').nth(1)).toBeFocused();
    await add.click();

    await page.getByRole('button', { name: 'Remove risk 2' }).click();
    await expect(page.getByLabel('The risk')).toHaveCount(2);
    await expect(page.getByLabel('The risk').nth(1)).toBeFocused();

    await page.getByRole('button', { name: 'Remove risk 2' }).click();
    await expect(page.getByLabel('The risk')).toBeFocused();

    await page.getByRole('button', { name: 'Remove risk 1' }).click();
    await expect(add).toBeFocused();
  });

  test('shows the generated record read only, and saves a processor', async ({ page }) => {
    const stub = await stubPrivacy(page, {}, processingAnswers());
    await page.goto(`${HOME}?view=processing`);

    // The record is folded by tool, with each tool's counts on its heading.
    const tool = page.locator('summary').filter({ hasText: 'Organisations and people' });
    await expect(tool).toContainText('1 table, 1 with personal data', slow);
    await tool.click();
    const record = page.getByRole('table', {
      name: 'Organisations and people: record of processing, one row for each table',
    });
    await expect(record).toContainText('party.person');
    await expect(record).toContainText('Keep a master record of people');
    await expect(record).toContainText('Legitimate interests');
    await expect(record.getByRole('button')).toHaveCount(0);

    await page.getByRole('button', { name: 'Add processor' }).first().click();
    const form = dialog(page, 'Add processor');
    await form.getByLabel('Name').fill('Mailbox Ltd');
    await form.getByLabel('What they do for you').fill('Sends our email');
    await form.getByRole('button', { name: 'Save processor' }).click();
    await expect(form).toBeHidden();

    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Processor saved. The record of processing has a new version.' }),
    ).toBeVisible();
    expect(sentWith(stub, 'POST /console/processors')?.body).toEqual({
      name: 'Mailbox Ltd',
      service: 'Sends our email',
      countryCode: 'GB',
      contractSignedOn: null,
      transferSafeguard: null,
    });
  });

  test('shows a consent audit, newest first', async ({ page }) => {
    await stubPrivacy(page, {}, consentAnswers());
    await page.goto(screen('consent', person.id));

    await expect(h1(page, 'Consent history')).toBeVisible(slow);
    const rows = page.getByRole('row');
    await expect(rows.nth(1)).toContainText('Withdrew consent');
    await expect(rows.nth(1)).toContainText('15 November 2026');
    await expect(rows.nth(2)).toContainText('Gave consent');
    await expect(rows.nth(2)).toContainText('Future funding opportunities');
  });

  test('counts consent for the purpose chosen on the overview', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(HOME);

    const panel = page.getByRole('region', {
      name: 'Consent for Future funding opportunities, month by month',
    });
    await expect(panel.getByRole('columnheader', { name: 'Started' })).toBeVisible(slow);
    await expect(panel.getByRole('columnheader', { name: 'Stopped' })).toBeVisible();
    const asked = page.waitForRequest((request) =>
      request.url().includes('/console/privacy-overview/consent?purpose=events'),
    );
    await page.getByLabel('Purpose').selectOption('Events and workshops');
    await asked;
  });
});

test.describe('the tool being off', () => {
  test('shows the not-found page and makes no privacy request', async ({ page }) => {
    const stub = await stubPrivacy(page, { modules: ['grants'] });
    await page.goto(`${HOME}?view=breaches`);

    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible(slow);
    expect(
      stub.sent.filter(({ key }) => /\/console\/(rights-requests|breaches|dpias)/.test(key)),
    ).toEqual([]);
  });
});

function processingAnswers(): Record<string, Handler> {
  return {
    'GET /console/records-of-processing': ok({
      generatedAt: '2027-01-04T06:00:00.000Z',
      tables: [
        {
          table: 'party.person',
          module: 'party',
          dataCategories: ['identity', 'contact'],
          sensitivity: 'personal',
          retention: { rule: 'until_erased', days: null },
          subjectPaths: ['party.person.id'],
          purpose: 'Keep a master record of people',
          legalBasis: 'legitimate_interests',
          processorIds: [],
        },
      ],
    }),
    'GET /console/processing-activities': ok({
      activities: [
        {
          id: uid(500),
          name: 'Funding mailing list',
          purpose: 'Tell people about new funds',
          legalBasis: 'consent',
          specialCategoryCondition: null,
          dataCategories: ['contact'],
          subjectCategories: ['applicants'],
          recipients: '',
          processorIds: [],
          transfersAbroad: '',
          retention: '',
          securityMeasures: '',
          updatedAt: '2027-01-02T09:00:00.000Z',
        },
      ],
      nextCursor: null,
    }),
    'GET /console/processors': ok({ processors: [], nextCursor: null }),
    'POST /console/processors': {
      status: 201,
      body: {
        id: uid(600),
        name: 'Mailbox Ltd',
        service: 'Sends our email',
        countryCode: 'GB',
        contractSignedOn: null,
        transferSafeguard: null,
        updatedAt: '2027-01-04T10:00:00.000Z',
      },
    },
  };
}

function consentAnswers(): Record<string, Handler> {
  const entry = (state: string, version: string, recordedAt: string) => ({
    purpose: 'future_funding',
    purposeLabel: 'Future funding opportunities',
    channel: 'email',
    state,
    privacyNoticeVersion: version,
    recordedAt,
  });
  return {
    [`GET /console/people/${person.id}/consent-history`]: ok({
      entries: [
        entry('given', '2026-10', '2026-10-01T09:00:00.000Z'),
        entry('withdrawn', '2026-11', '2026-11-15T10:30:00.000Z'),
      ],
    }),
  };
}

test.describe('requests from the portal', () => {
  const portal = (changes: Record<string, unknown> = {}) => ({
    ...rightsRequest(1, { identityCheck: 'verified' }),
    channel: 'portal',
    ...changes,
  });
  const message = (n: number, side: 'person' | 'staff', body: string) => ({
    id: uid(500 + n),
    side,
    body,
    sentAt: '2027-01-03T10:00:00.000Z',
    membershipId: null,
  });

  test('shows how the person was checked, and writes back to them', async ({ page }) => {
    const path = `/console/rights-requests/${uid(1)}/messages`;
    const first = message(1, 'person', 'Only the latest one, please.');
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(1)}`]: ok(portal()),
        [`GET ${path}`]: ok({ portal: true, messages: [first] }),
        [`POST ${path}`]: {
          status: 201,
          body: { portal: true, messages: [first, message(2, 'staff', 'On its way.')] },
        },
      },
    );
    await page.goto(screen('request', uid(1)));
    await expect(page.getByText('Verified: they confirmed their sign-in to send it')).toBeVisible(
      slow,
    );
    await expect(page.getByText('Only the latest one, please.')).toBeVisible();
    await page.getByLabel('Write to them').fill('On its way.');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('On its way.')).toBeVisible();
    await expect(page.getByLabel('Write to them')).toHaveValue('');
    expect(sentWith(stub, `POST ${path}`)?.body).toEqual({ body: 'On its way.' });

    // Where it came from is a fact, so it is not offered as a choice.
    await page.getByRole('button', { name: 'Edit request' }).click();
    await expect(dialog(page, 'Edit request').getByLabel('How it arrived')).toHaveCount(0);

    // The save says which copy it changed, so that a colleague's change is not replaced unseen.
    const saving = page.waitForRequest((sent) => sent.method() === 'PUT');
    await dialog(page, 'Edit request').getByRole('button', { name: 'Save request' }).click();
    expect((await saving).headers()['opened-at']).toBe(portal().updatedAt);
  });

  test('changes how the portal takes them', async ({ page }) => {
    const path = '/console/rights-request-settings';
    const setting = { takesRequests: true, staffCheck: false, introduction: '' };
    const stub = await stubPrivacy(
      page,
      {},
      {
        [`GET ${path}`]: ok({ ...setting, updatedAt: null }),
        [`PUT ${path}`]: ok({
          ...setting,
          staffCheck: true,
          updatedAt: '2026-12-01T09:00:00.000Z',
        }),
      },
    );
    await page.goto(`${HOME}?view=settings`);
    await page.getByLabel('Check who they are ourselves as well').check(slow);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Settings saved.')).toBeVisible();
    expect(sentWith(stub, `PUT ${path}`)?.body).toEqual({ ...setting, staffCheck: true });
  });
});

const oneHold = {
  'GET /console/legal-holds': ok({ holds: [listedHold(hold())], nextCursor: null }),
  [`GET /console/legal-holds/${uid(400)}`]: ok(hold()),
};

test.describe('legal holds', () => {
  test('places one on a person chosen from the record', async ({ page }) => {
    const stub = await stubPrivacy(
      page,
      {},
      {
        ...findsThePerson,
        ...oneHold,
        'POST /console/legal-holds': { status: 201, body: hold() },
      },
    );
    await page.goto(`${HOME}?view=holds`);
    await expect(h1(page, 'Legal holds')).toBeVisible(slow);
    await page.getByRole('button', { name: 'Place hold' }).click();
    const form = dialog(page, 'Place a legal hold');
    await choosePerson(form);
    await form.getByLabel('Look at it again on').fill('2027-02-05');
    await form.getByRole('button', { name: 'Place hold' }).click();

    await expect(h1(page, 'Sam Taylor')).toBeVisible(slow);
    expect(sentWith(stub, 'POST /console/legal-holds')?.body).toEqual({
      personId: person.id,
      reason: 'legal_claim',
      details: '',
      reviewOn: '2027-02-05',
    });
  });

  test('asks whether one past its date is still needed, and lifts it', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      {
        [`GET /console/legal-holds/${uid(400)}`]: ok(
          hold({ state: 'review_due', reviewOn: '2027-01-01' }),
        ),
        [`POST /console/legal-holds/${uid(400)}/lifting`]: ok(
          hold({ state: 'lifted', liftedAt: '2027-01-04T10:00:00.000Z', liftedBy: uid(2) }),
        ),
      },
    );
    await page.goto(screen('hold', uid(400)));
    await expect(page.getByText('Is this hold still needed?')).toBeVisible(slow);
    await page.getByRole('button', { name: 'Lift hold' }).click();
    await dialog(page, 'Lift this hold').getByRole('button', { name: 'Lift hold' }).click();
    await expect(page.getByText('It no longer stops an erasure.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lift hold' })).toHaveCount(0);
  });

  test('are not shown to a member who may not manage them', async ({ page }) => {
    const stub = await stubPrivacy(page, {
      permissions: permissions.filter((name) => name !== 'privacy.holds.manage'),
    });
    await page.goto(screen('request', uid(1)));
    await expect(h1(page, 'Access request')).toBeVisible(slow);
    await expect(page.getByRole('link', { name: 'Legal holds' })).toHaveCount(0);
    await expect(page.getByText('Legal hold')).toHaveCount(0);
    expect(stub.sent.some(({ key }) => key.includes('legal-holds'))).toBe(false);
  });
});

test.describe('accessibility', () => {
  test('@a11y the legal holds, one of them and the form have no axe violations', async ({
    page,
  }) => {
    await fixClock(page);
    await stubPrivacy(page, {}, oneHold);
    await page.goto(`${HOME}?view=holds`);
    await page.getByRole('button', { name: 'Place hold' }).click(slow);
    await expect(dialog(page, 'Place a legal hold')).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await expectNoViolations(page);
    await page.getByRole('link', { name: 'Sam Taylor' }).click();
    await expect(h1(page, 'Sam Taylor')).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y a request from the portal and the settings have no axe violations', async ({
    page,
  }) => {
    await fixClock(page);
    await stubPrivacy(
      page,
      {},
      {
        [`GET /console/rights-requests/${uid(1)}`]: ok({ ...rightsRequest(1), channel: 'portal' }),
        [`GET /console/rights-requests/${uid(1)}/messages`]: ok({
          portal: true,
          messages: [
            {
              id: uid(501),
              side: 'person',
              body: 'Only the latest one, please.',
              sentAt: '2027-01-03T10:00:00.000Z',
              membershipId: null,
            },
          ],
        }),
        [`GET /console/rights-requests/${uid(1)}/files`]: ok({
          files: [
            {
              id: uid(601),
              name: 'What we hold about you.docx',
              type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              bytes: 48_000,
              uploadedAt: '2027-01-04T10:00:00.000Z',
              openedAt: null,
              until: '2027-04-04',
            },
          ],
        }),
        'GET /console/rights-request-settings': ok({
          takesRequests: true,
          staffCheck: false,
          introduction: '',
          updatedAt: null,
        }),
      },
    );
    await page.goto(screen('request', uid(1)));
    await expect(page.getByText('Only the latest one, please.')).toBeVisible(slow);
    await expect(page.getByRole('link', { name: 'What we hold about you.docx' })).toBeVisible();
    await expectNoViolations(page);
    await page.getByRole('button', { name: 'Hand over a file' }).click();
    await expect(dialog(page, 'Hand Sam Taylor a file')).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Take back/ }).click();
    await expect(dialog(page, 'Take this file back?')).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await page.goto(`${HOME}?view=settings`);
    await expect(h1(page, 'Data protection settings')).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y the overview has no axe violations', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(HOME);
    await expect(h1(page, 'Data protection overview')).toBeVisible(slow);
    await expect(page.getByRole('heading', { name: 'Consent to be contacted' })).toBeVisible();
    await expect(page.getByLabel('Purpose')).toHaveValue('future_funding');
    await expectNoViolations(page);
  });

  test('@a11y the request list has no axe violations', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(REQUESTS);
    await expect(page.getByText('Overdue by 3 days')).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y a request with the export dialog open has no axe violations', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(screen('request', uid(1)));
    await page.getByRole('button', { name: "Export this person's data" }).click();
    await expect(dialog(page, "Export this person's data")).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y a request with the erasure dialog open has no axe violations', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page);
    await page.goto(screen('request', uid(2)));
    await page.getByRole('button', { name: "Erase this person's data" }).click();
    await expect(dialog(page, "Erase this person's data")).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y the breach detail has no axe violations', async ({ page }) => {
    await fixClock(page);
    await stubPrivacy(page, {}, { [`GET /console/breaches/${uid(300)}`]: ok(breach()) });
    await page.goto(screen('breach', uid(300)));
    await expect(h1(page, 'Breach')).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y the DPIA form has no axe violations', async ({ page }) => {
    await stubPrivacy(
      page,
      {},
      { 'GET /console/processing-activities': ok({ activities: [], nextCursor: null }) },
    );
    await page.goto(screen('dpia', 'new'));
    await expect(h1(page, 'New DPIA')).toBeVisible(slow);
    await page.getByRole('button', { name: 'Add risk' }).click();
    await expectNoViolations(page);
  });

  test('@a11y the records of processing have no axe violations', async ({ page }) => {
    await stubPrivacy(page, {}, processingAnswers());
    await page.goto(`${HOME}?view=processing`);
    await expect(
      page.getByRole('table', { name: 'Processing activities, one row for each activity' }),
    ).toBeVisible(slow);
    await expectNoViolations(page);
  });

  test('@a11y the consent audit has no axe violations', async ({ page }) => {
    await stubPrivacy(page, {}, consentAnswers());
    await page.goto(screen('consent', person.id));
    await expect(h1(page, 'Consent history')).toBeVisible(slow);
    await expectNoViolations(page);
  });
});
