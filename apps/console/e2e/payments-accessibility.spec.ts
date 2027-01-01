// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Payments pages and the Approvals page in Settings, at
// desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at desktop
// width in the dark scheme, with the API's answers stubbed. In
// console-production they run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PAYEE = uuid(1);
const RUN = uuid(20);

/** Every Payments duty at once, which no one person should hold, so each page shows all it can. */
const everything = {
  modules: ['grants', 'finance'],
  permissions: [
    'finance.payees.read',
    'finance.bank_details.propose',
    'finance.bank_details.approve',
    'finance.bank_details.reveal',
    'finance.payments.read',
    'finance.payment_runs.prepare',
    'finance.payment_runs.approve',
    'finance.payment_runs.release',
    'platform.settings.manage',
  ],
};

const request = (n: number, payeeName: string, payable: boolean) => ({
  id: uuid(n),
  payeePartyId: PAYEE,
  payeeName,
  amountMinor: 425_000,
  currency: 'GBP',
  base: { amountMinor: 425_000, currency: 'GBP', rate: null },
  dueOn: '2027-02-26',
  source: { module: 'grants', kind: 'award_payment', id: uuid(n + 100) },
  status: 'waiting',
  runId: null,
  paidOn: null,
  payable,
  requestedAt: '2026-12-01T10:00:00.000Z',
});

const summary = (status: string) => ({
  id: RUN,
  status,
  createdBy: uuid(901),
  createdAt: '2026-12-01T10:00:00.000Z',
  itemCount: 1,
  totalMinor: 425_000,
  currency: 'GBP',
  releasedAt: null,
  releaseCount: 0,
  paidOn: null,
});

const approval = (requiredApprovals: number) => ({
  requestId: uuid(30),
  status: 'pending',
  approvals: 0,
  requiredApprovals,
  canDecide: true,
  needsAuthority: false,
});

const run = {
  ...summary('submitted'),
  items: [
    {
      requestId: uuid(10),
      payeePartyId: PAYEE,
      payeeName: 'Larkspur Community Hall',
      accountLast4: '5678',
      amountMinor: 425_000,
      dueOn: '2027-02-26',
      reference: 'FF0000000000',
      newAccount: true,
      sameDetailsElsewhere: false,
      source: { module: 'grants', kind: 'award_payment', id: uuid(110) },
    },
  ],
  approval: approval(2),
  releaseProblem: 'approval_needed',
  fileSha256: null,
  people: { madeBy: 'Ann Example', approvedBy: [], releasedBy: null, paidBy: null },
};

const version = (n: number, status: string, change: Record<string, unknown> = {}) => ({
  id: uuid(n),
  payeePartyId: PAYEE,
  accountLast4: String(5000 + n),
  status,
  kind: 'uk',
  country: 'GB',
  bic: null,
  copResult: 'not_checked',
  proposedBy: uuid(901),
  proposedAt: '2026-12-01T10:00:00.000Z',
  approvedAt: null,
  activeFrom: null,
  closeReason: null,
  verifiedBy: [],
  sameDetailsElsewhere: false,
  approval: null,
  ...change,
});

const states = [
  {
    name: 'the payments waiting and the runs',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/runs': {
          status: 200,
          body: {
            runs: [summary('submitted')],
            totals: {
              runs: 1,
              amounts: [{ currency: 'GBP', totalMinor: summary('submitted').totalMinor }],
            },
            nextCursor: null,
          },
        },
        'GET /console/payments/requests': {
          status: 200,
          body: {
            currency: 'GBP',
            requests: [
              request(10, 'Larkspur Community Hall', true),
              request(11, 'Mill Lane Arts', false),
            ],
          },
        },
      });
      await page.goto('/northfield/payments');
      await expect(page.getByRole('table', { name: 'Payments waiting to be paid' })).toBeVisible();
    },
  },
  {
    name: 'a run about to be made, with a payment ticked to leave out',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/runs': {
          status: 200,
          body: { runs: [], totals: { runs: 0, amounts: [] }, nextCursor: null },
        },
        'GET /console/payments/requests': {
          status: 200,
          body: {
            currency: 'GBP',
            requests: [
              request(10, 'Larkspur Community Hall', true),
              request(12, 'Quarry Road Youth Club', true),
            ],
          },
        },
      });
      await page.goto('/northfield/payments');
      await page.getByText('Leave payments out of this run').click();
      await page.getByRole('checkbox', { name: /Quarry Road Youth Club/ }).check();
      await expect(page.getByRole('group', { name: /Payments to leave out/ })).toBeVisible();
    },
  },
  {
    name: 'a draft payment run, with payments that can be left out',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/runs/${RUN}`]: {
          status: 200,
          body: {
            ...run,
            status: 'draft',
            itemCount: 2,
            totalMinor: 850_000,
            items: [
              ...run.items,
              {
                ...run.items[0],
                requestId: uuid(12),
                payeeName: 'Quarry Road Youth Club',
                newAccount: false,
                sameDetailsElsewhere: false,
              },
            ],
            approval: null,
            releaseProblem: null,
          },
        },
      });
      await page.goto(`/northfield/payments/runs/${RUN}`);
      await expect(
        page.getByRole('button', {
          name: 'Leave out the payment of £4,250 to Quarry Road Youth Club',
        }),
      ).toBeVisible();
    },
  },
  {
    name: 'a payment run waiting for approval',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/runs/${RUN}`]: { status: 200, body: run },
      });
      await page.goto(`/northfield/payments/runs/${RUN}`);
      await expect(page.getByRole('button', { name: 'Approve this run' })).toBeVisible();
    },
  },
  {
    name: 'the remittance advice of a paid run',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/runs/${RUN}`]: {
          status: 200,
          body: { ...run, status: 'paid', paidOn: '2027-02-27', releaseProblem: null },
        },
      });
      await page.goto(`/northfield/payments/runs/${RUN}/remittance`);
      await expect(
        page.getByRole('region', { name: 'Larkspur Community Hall', exact: true }),
      ).toBeVisible();
    },
  },
  {
    name: 'a paid run with a payment that came back from the bank (#285)',
    open: async (page: Page) => {
      const [item] = run.items;
      await stubSignedIn(page, everything, {
        [`GET /console/payments/runs/${RUN}`]: {
          status: 200,
          body: {
            ...run,
            status: 'paid',
            paidOn: '2027-02-27',
            releaseProblem: null,
            items: [
              { ...item, requestId: uuid(11), newAccount: false },
              {
                ...item,
                cameBack: {
                  on: '2027-03-02',
                  reason: 'account_closed',
                  note: 'Bank says the account closed last month',
                  againId: uuid(12),
                },
              },
            ],
          },
        },
      });
      await page.goto(`/northfield/payments/runs/${RUN}`);
      await expect(page.getByRole('button', { name: /^Undo/ })).toBeVisible();
    },
  },
  {
    name: "the lines of a bank's file, with the payments found for them (ADR 0122)",
    open: async (page: Page) => {
      const payment = (n: number, payeeName: string, amountMinor: number) => ({
        requestId: uuid(n),
        reference: `FF${String(n).padStart(10, '0')}`,
        payeePartyId: uuid(n + 100),
        payeeName,
        amountMinor,
        currency: 'GBP',
        source: { module: 'grants', kind: 'award_payment', id: uuid(n + 200) },
        runId: uuid(n + 300),
        paidOn: '2026-03-04',
        cameBackOn: null,
        lineId: null,
      });
      await stubSignedIn(page, everything, {
        'GET /console/payments/bank': {
          status: 200,
          body: {
            currency: 'GBP',
            currencies: ['GBP', 'EUR'],
            from: '2026-01-01',
            to: '2026-05-05',
            payments: [
              payment(1, 'Larkspur Community Hall', 425_000),
              payment(2, 'Mill Lane Arts', 90_000),
              payment(3, 'Harbour Food Bank', 70_000),
            ],
            lines: [],
            truncated: false,
          },
        },
      });
      await page.goto('/northfield/payments/bank');
      await page.getByLabel('CSV file').setInputFiles({
        name: 'march.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          [
            'Date,Description,Paid out,Paid in',
            '04/03/2026,LARKSPUR FF0000000001,4250.00,',
            '05/03/2026,LARKSPUR FF0000000001,4250.00,',
            '05/03/2026,MILL FF0000000002,905.00,',
          ].join('\n'),
        ),
      });
      await page.getByRole('button', { name: 'Find the payments' }).click();
      await expect(page.getByText('May have been paid twice')).toBeVisible();
    },
  },
  {
    name: 'the payees',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/payments/payees': {
          status: 200,
          body: {
            currency: 'GBP',
            payees: [
              {
                partyId: PAYEE,
                name: 'Larkspur Community Hall',
                bankDetails: 'active',
                changePending: true,
                accountLast4: '5678',
                waitingCount: 1,
                waitingMinor: 425_000,
              },
              {
                partyId: uuid(2),
                name: 'Mill Lane Arts',
                bankDetails: 'none',
                changePending: false,
                accountLast4: null,
                waitingCount: 1,
                waitingMinor: 425_000,
              },
            ],
          },
        },
      });
      await page.goto('/northfield/payments/payees');
      await expect(page.getByRole('table', { name: 'Payees' })).toBeVisible();
    },
  },
  {
    name: "a payee's bank details, with a change waiting and details in use",
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/payees/${PAYEE}/bank-details`]: {
          status: 200,
          body: {
            payeePartyId: PAYEE,
            payeeName: 'Larkspur Community Hall',
            versions: [
              version(41, 'proposed', { sameDetailsElsewhere: true, approval: approval(1) }),
              version(40, 'active', {
                approvedAt: '2026-11-02T09:00:00.000Z',
                activeFrom: '2026-11-05T09:00:00.000Z',
                verifiedBy: [uuid(902)],
              }),
              version(39, 'rejected', { closeReason: 'not_verified' }),
            ],
          },
        },
      });
      await page.goto(`/northfield/payments/payees/${PAYEE}`);
      await expect(page.getByRole('button', { name: 'Approve these details' })).toBeVisible();
    },
  },
  {
    name: "a payee's new bank details form, opened from its fold (#302)",
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        [`GET /console/payments/payees/${PAYEE}/bank-details`]: {
          status: 200,
          body: {
            payeePartyId: PAYEE,
            payeeName: 'Larkspur Community Hall',
            versions: [
              version(40, 'active', {
                approvedAt: '2026-11-02T09:00:00.000Z',
                activeFrom: '2026-11-05T09:00:00.000Z',
                verifiedBy: [uuid(902)],
              }),
            ],
          },
        },
      });
      await page.goto(`/northfield/payments/payees/${PAYEE}`);
      await page.getByRole('button', { name: 'Enter new bank details' }).click();
      await expect(page.getByRole('textbox', { name: 'Name on the account' })).toBeVisible();
    },
  },
  {
    name: 'how many people must approve, in Settings',
    open: async (page: Page) => {
      await stubSignedIn(page, everything, {
        'GET /console/settings/approvals': {
          status: 200,
          body: {
            workflows: [
              {
                key: 'finance.payment_run',
                version: 1,
                steps: [
                  {
                    id: 'approve_run',
                    label: 'Approve a payment run',
                    approvers: 2,
                    minApprovers: 1,
                    maxApprovers: 5,
                    shippedApprovers: 2,
                    movesMoney: true,
                  },
                ],
              },
            ],
          },
        },
      });
      await page.goto('/northfield/settings/approvals');
      await expect(page.getByRole('combobox', { name: /Approve a payment run/ })).toBeVisible();
    },
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
