// SPDX-License-Identifier: AGPL-3.0-or-later

import { todayIn } from '@pixel-scientists/domain/platform';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  approval,
  id,
  ME,
  open,
  PAYEE,
  request,
  run,
  RUN,
  session,
  stubFetch,
  version,
} from './harness.test.tsx';
import { shift } from './PaymentsOverview.tsx';

/** Today where the organisation is, which a session in these tests puts in the UK. */
const today = () => todayIn('Europe/London');

const preparer = session(['finance.payment_runs.prepare']);
const approver = session(['finance.payment_runs.approve']);
const releaser = session(['finance.payment_runs.release']);
const reader = session([]);
/** Somebody who reads payments and not payees. */
const paymentsOnly = { ...reader, permissions: ['finance.payments.read'] };

/** A run as the list answers it: without its payments, approval and file. */
const summary = (whole: ReturnType<typeof run>) =>
  Object.fromEntries(
    Object.entries(whole).filter(
      ([key]) => !['items', 'approval', 'releaseProblem', 'fileSha256', 'people'].includes(key),
    ),
  );

/** A page of runs as the list answers it, with totals over the runs given. */
const runsPage = (runs: readonly Record<string, unknown>[], nextCursor: string | null = null) => ({
  status: 200,
  body: {
    runs,
    totals: {
      runs: runs.length,
      amounts:
        runs.length === 0
          ? []
          : [
              {
                currency: 'GBP',
                totalMinor: runs.reduce((sum, { totalMinor }) => sum + Number(totalMinor), 0),
              },
            ],
    },
    nextCursor,
  },
});

/** What the page reads: the first page of runs, the open runs, and those paid in the last year. */
const listApi = (requests: unknown[], runs: readonly Record<string, unknown>[] = []) => ({
  'GET /runs': runsPage(runs),
  'GET /runs?status=open': runsPage(
    runs.filter(({ status }) =>
      ['draft', 'submitted', 'approved', 'released'].includes(String(status)),
    ),
  ),
  [`GET /runs?status=paid&paidFrom=${shift(today(), -365)}`]: runsPage(
    runs.filter(({ status }) => status === 'paid'),
  ),
  'GET /requests?status=waiting': { status: 200, body: { currency: 'GBP', requests } },
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the payments page', () => {
  it('shows a reader what is waiting and the runs, with nothing to change', async () => {
    stubFetch(listApi([request(10)], [summary(run())]));
    open('/payments', reader);
    const waiting = await screen.findByRole('table', { name: 'Payments waiting to be paid' });
    expect(within(waiting).getByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
    expect(within(waiting).getByText('Grant award')).toBeTruthy();
    expect(within(waiting).getByText('£2,500')).toBeTruthy();
    expect(within(waiting).getByText('26 February 2027')).toBeTruthy();
    expect(
      within(screen.getByRole('table', { name: 'Payment runs, newest first' })).getByText('Draft'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make a payment run' })).toBeNull();
  });

  it('shows a payee as plain text to somebody who may not open payees (#1193)', async () => {
    stubFetch(listApi([request(10)]));
    open('/payments', paymentsOnly);
    const waiting = await screen.findByRole('table', { name: 'Payments waiting to be paid' });
    expect(within(waiting).getByText('Riverside Trust')).toBeTruthy();
    expect(within(waiting).queryByRole('link', { name: 'Riverside Trust' })).toBeNull();

    cleanup();
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: run() } });
    open(`/payments/runs/${RUN}`, paymentsOnly);
    expect(await screen.findByText('Riverside Trust')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Riverside Trust' })).toBeNull();
  });

  it('heads the page with figures and the steps waiting on the reader', async () => {
    stubFetch(
      listApi(
        [
          request(10),
          request(11, { payable: false, dueOn: '2026-01-05', payeeName: 'Mill Lane Arts' }),
        ],
        [
          summary(run({ status: 'submitted', createdBy: id(901), totalMinor: 120_000 })),
          summary(run({ id: id(21), status: 'submitted', createdBy: ME })),
          summary(
            run({ id: id(22), status: 'paid', paidOn: new Date().toISOString().slice(0, 10) }),
          ),
        ],
      ),
    );
    open('/payments', session(['finance.payment_runs.approve', 'finance.payees.read']));
    const figures = await screen.findByRole('group', { name: 'Payment figures' });
    expect(within(figures).getByText('£5,000')).toBeTruthy();
    expect(within(figures).getByText('2 payments, 1 ready to pay')).toBeTruthy();
    expect(within(figures).getByText('1 payment past the due date')).toBeTruthy();
    expect(within(figures).getByText('£3,700')).toBeTruthy();
    expect(within(figures).getByText('2 runs')).toBeTruthy();
    // Only the run someone else made waits on this approver.
    const approve = screen.getAllByText(/^Approve the payment run made/);
    expect(approve).toHaveLength(1);
    expect(screen.getByText('One payee has no bank details in use')).toBeTruthy();
    // The link is named with its notice's title, so a list of links does not read "Open the run" alone.
    expect(
      screen
        .getByRole('link', { name: /^Open the run: Approve the payment run made/ })
        .getAttribute('href'),
    ).toContain(`/payments/runs/${RUN}`);
  });

  it('counts as paid what stayed paid, and says what came back (#960)', async () => {
    const api = listApi([]);
    const paidRuns = `GET /runs?status=paid&paidFrom=${shift(today(), -365)}`;
    const body = runsPage([]).body;
    stubFetch({
      ...api,
      [paidRuns]: {
        status: 200,
        body: {
          ...body,
          totals: {
            runs: 12,
            amounts: [{ currency: 'GBP', totalMinor: 900_000, returnedMinor: 312_500 }],
          },
        },
      },
    });
    open('/payments', reader);
    const figures = await screen.findByRole('group', { name: 'Payment figures' });
    expect(within(figures).getByText('£5,875')).toBeTruthy();
    expect(
      within(figures).getByText('12 runs, not counting £3,125 that came back from the bank'),
    ).toBeTruthy();
  });

  it('does not call a payment ready that would go back to the details it came back from', async () => {
    const paysAgain = {
      requestId: id(12),
      cameBackOn: '2026-12-15',
      reason: 'account_closed',
      sameDetails: true,
    };
    stubFetch(listApi([request(10), request(11, { paysAgain, payeeName: 'Mill Lane Arts' })]));
    open('/payments', session(['finance.payment_runs.prepare', 'finance.payees.read']));
    const figures = await screen.findByRole('group', { name: 'Payment figures' });
    expect(within(figures).getByText('2 payments, 1 ready to pay')).toBeTruthy();
    expect(
      screen.getByText('1 payment would go to the same bank details it came back from'),
    ).toBeTruthy();
    // It can still go into a run, so the form says so rather than leaving it out.
    expect(
      screen.getByText(
        /2 of 2 now\. That is 1 ready to pay and 1 that would go to the same details it came back from\./,
      ),
    ).toBeTruthy();

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Bank details' }),
      'Same details it came back from',
    );
    const waiting = screen.getByRole('table', { name: 'Payments waiting to be paid' });
    expect(within(waiting).getByRole('link', { name: 'Mill Lane Arts' })).toBeTruthy();
    expect(within(waiting).queryByRole('link', { name: 'Riverside Trust' })).toBeNull();
  });

  it('shows a reader the figures but no steps', async () => {
    stubFetch(listApi([request(10)], [summary(run({ status: 'submitted', createdBy: id(901) }))]));
    open('/payments', reader);
    expect(await screen.findByRole('group', { name: 'Payment figures' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'What needs doing' })).toBeNull();
  });

  it('pages the runs and filters them by where they stand (#276)', async () => {
    const user = userEvent.setup();
    const first = summary(run({ status: 'paid', paidOn: '2026-12-01' }));
    const older = summary(run({ id: id(31), status: 'paid', paidOn: '2026-06-01' }));
    stubFetch({
      ...listApi([request(10)], [first]),
      'GET /runs': {
        ...runsPage([first], 'next-page'),
        body: { ...runsPage([first], 'next-page').body, totals: { runs: 2, amounts: [] } },
      },
      'GET /runs?cursor=next-page': runsPage([older]),
      'GET /runs?status=cancelled': runsPage([]),
    });
    open('/payments', reader);
    const runs = await screen.findByRole('table', { name: 'Payment runs, newest first' });
    expect(screen.getByText('The newest 1 of 2 runs')).toBeTruthy();
    expect(within(runs).getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Show more runs' }));
    await waitFor(() => {
      expect(within(runs).getAllByRole('row')).toHaveLength(3);
    });
    expect(screen.queryByRole('button', { name: 'Show more runs' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Show'), 'cancelled');
    expect(await screen.findByText('No runs match.')).toBeTruthy();
  });

  it('says a cancelled run was not paid, and an open one not yet', async () => {
    const cancelled = summary(run({ id: id(32), status: 'cancelled' }));
    const open_ = summary(run({ id: id(33), status: 'submitted' }));
    stubFetch(listApi([request(10)], [cancelled, open_]));
    open('/payments', reader);
    const runs = await screen.findByRole('table', { name: 'Payment runs, newest first' });
    const [, first, second] = within(runs).getAllByRole('row');
    expect(first && within(first).getByText('Not paid')).toBeTruthy();
    expect(second && within(second).getByText('Not yet')).toBeTruthy();
  });

  it('takes its figures from the count of every payment where the list is cut short', async () => {
    stubFetch({
      ...listApi([request(10), request(11, { payeeName: 'Mill Lane Arts' })]),
      'GET /requests?status=waiting': {
        status: 200,
        body: {
          currency: 'GBP',
          requests: [request(10), request(11, { payeeName: 'Mill Lane Arts' })],
          truncated: true,
          totals: {
            payments: 520,
            amounts: [{ currency: 'GBP', totalMinor: 130_000_000 }],
            dueSoon: { amounts: [{ currency: 'GBP', totalMinor: 750_000 }], overdue: 3 },
            notPayable: {
              payments: 12,
              payees: 4,
              amounts: [{ currency: 'GBP', totalMinor: 3_000_000 }],
            },
            // Neither row listed pays a returned payment again: these are past the list.
            sameDetails: 3,
          },
        },
      },
    });
    open('/payments', session(['finance.payees.read', 'finance.payment_runs.prepare']));
    const figures = await screen.findByRole('group', { name: 'Payment figures' });
    // A run is offered what the server counted, and told that one run does not hold them all.
    expect(
      screen.getByText(/bank details in use: 508 of 520 now\..* One run holds 500 payments/),
    ).toBeTruthy();
    // Not the £5,000 of the two rows listed.
    expect(within(figures).getByText('£1,300,000')).toBeTruthy();
    expect(within(figures).getByText('520 payments, the 2 due soonest listed below')).toBeTruthy();
    expect(within(figures).getByText('£7,500')).toBeTruthy();
    expect(within(figures).getByText('3 payments past the due date')).toBeTruthy();
    expect(screen.getByText('4 payees have no bank details in use')).toBeTruthy();
    expect(screen.getByText(/^12 payments \(£30,000\) cannot go into a run/)).toBeTruthy();
    expect(screen.getByText('Only the payments due soonest are listed')).toBeTruthy();
    expect(screen.getByText(/^520 payments are waiting\./)).toBeTruthy();
    expect(
      screen.getByText('3 payments would go to the same bank details they came back from'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /That is 505 ready to pay and 3 that would go to the same details they came back from\./,
      ),
    ).toBeTruthy();
  });

  it('says nothing about a list that is whole', async () => {
    stubFetch(listApi([request(10)]));
    open('/payments', reader);
    await screen.findByRole('group', { name: 'Payment figures' });
    expect(screen.queryByText('Only the payments due soonest are listed')).toBeNull();
  });

  it('lets a preparer cancel a waiting payment', async () => {
    const sent = stubFetch({
      ...listApi([request(10), request(11, { payeeName: 'Mill Lane Arts' })]),
      [`POST /requests/${id(10)}/cancel`]: {
        status: 200,
        body: request(10, { status: 'cancelled' }),
      },
    });
    open('/payments', preparer);
    const cancel = await screen.findByRole('button', {
      name: 'Cancel the payment of £2,500 to Riverside Trust',
    });
    // It asks first, and keeping the payment sends nothing.
    await userEvent.click(cancel);
    const question = await screen.findByRole('dialog', {
      name: 'Cancel the payment of £2,500 to Riverside Trust?',
    });
    expect(within(question).getByText(/has to ask again\.$/)).toBeTruthy();
    await userEvent.click(within(question).getByRole('button', { name: 'Keep the payment' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST '))).toBe(false);

    await userEvent.click(cancel);
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel the payment' }),
    );
    expect(await screen.findByText('Payment of £2,500 to Riverside Trust cancelled.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Riverside Trust' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Mill Lane Arts' })).toBeTruthy();
    expect(sent.at(-1)?.key).toBe(`POST /requests/${id(10)}/cancel`);
  });

  it("moves to a payment's tasks when they open, under the whole list", async () => {
    stubFetch({
      ...listApi([request(10), request(11, { payeeName: 'Mill Lane Arts' })]),
      [`GET /requests/${id(10)}/tasks`]: { status: 200, body: { tasks: [], assignable: [] } },
    });
    open('/payments', preparer);
    await screen.findByRole('link', { name: 'Riverside Trust' });
    const tasks = screen
      .getAllByRole('button')
      .find((button) => button.textContent === 'Tasks on the payment to Riverside Trust');
    expect(tasks).toBeTruthy();
    if (tasks) await userEvent.click(tasks);
    const heading = await screen.findByRole('heading', {
      name: 'Tasks on the payment of £2,500 to Riverside Trust',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
  });

  it('makes a run of everything waiting and opens it', async () => {
    const sent = stubFetch({
      ...listApi([request(10)]),
      'POST /runs': { status: 201, body: { ...run(), skipped: [] } },
      [`GET /runs/${RUN}`]: { status: 200, body: run() },
    });
    open('/payments', preparer);
    await userEvent.click(await screen.findByRole('button', { name: 'Make a payment run' }));
    // The heading says which run it is, by when it was made, as the list of runs does.
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Payment run made \d+ \w+ \d{4}, / }),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /runs')?.body).toEqual({});
    expect(window.location.pathname).toBe(`/payments/runs/${RUN}`);
  });

  it('asks which currency to pay, and says what the run left out and why (#1141)', async () => {
    const yen = { currency: 'JPY', amountMinor: 125_000 };
    const sent = stubFetch({
      ...listApi([
        request(10),
        request(11, { payeeName: 'Kyoto Trust', dueOn: '2027-01-05', ...yen }),
        request(12, { payeeName: 'No Details Yet', payable: false }),
      ]),
      'POST /runs': {
        status: 201,
        body: {
          ...run(),
          skipped: [
            { requestId: id(12), reason: 'no_bank_details' },
            { requestId: id(11), reason: 'other_currency' },
          ],
        },
      },
      [`GET /runs/${RUN}`]: { status: 200, body: run() },
    });
    open('/payments', preparer);
    const user = userEvent.setup();
    const choice = await screen.findByLabelText('Currency to pay');
    expect(screen.getByText(/A run pays one currency.*1 in JPY, 1 in GBP/)).toBeTruthy();
    // The soonest due goes first unless the member says otherwise.
    expect((choice as HTMLSelectElement).value).toBe('JPY');
    await user.selectOptions(choice, 'GBP');
    await user.click(screen.getByRole('button', { name: 'Make a payment run' }));
    expect(await screen.findByText('2 payments left out of this run')).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /runs')?.body).toEqual({ currency: 'GBP' });
    expect(screen.getByText(/^No Details Yet, .*: no approved bank details\.$/)).toBeTruthy();
    expect(screen.getByText(/^Kyoto Trust, .*: in another currency/)).toBeTruthy();
  });

  it('leaves the payments ticked out of the run it makes (#731)', async () => {
    const sent = stubFetch({
      ...listApi([
        request(10),
        request(11, { payeeName: 'Hilltop Club', amountMinor: 220_000, dueOn: '2027-01-05' }),
        request(12, { payeeName: 'No Details Yet', payable: false }),
      ]),
      'POST /runs': { status: 201, body: { ...run(), skipped: [] } },
      [`GET /runs/${RUN}`]: { status: 200, body: run() },
    });
    open('/payments', preparer);
    const user = userEvent.setup();
    await user.click(await screen.findByText('Leave payments out of this run'));
    const group = screen.getByRole('group', { name: /Payments to leave out/ });
    // Only what a run would take is offered, soonest first.
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((box) => box.parentElement?.textContent),
    ).toEqual([
      'Hilltop Club, £2,200, due 5 January 2027',
      'Riverside Trust, £2,500, due 26 February 2027',
    ]);

    // Every one ticked leaves nothing to pay, which the form says before it asks.
    await user.click(within(group).getByRole('checkbox', { name: /Hilltop Club/ }));
    await user.click(within(group).getByRole('checkbox', { name: /Riverside Trust/ }));
    await user.click(screen.getByRole('button', { name: 'Make a payment run' }));
    expect(await screen.findAllByText('Leave at least one payment in the run.')).not.toHaveLength(
      0,
    );
    expect(sent.some(({ key }) => key === 'POST /runs')).toBe(false);

    await user.click(within(group).getByRole('checkbox', { name: /Riverside Trust/ }));
    await user.click(screen.getByRole('button', { name: 'Make a payment run' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Payment run made/ }),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /runs')?.body).toEqual({ requestIds: [id(10)] });
  });

  it('offers nothing to leave out where one payment waits, or the list is cut short', async () => {
    stubFetch(listApi([request(10)]));
    open('/payments', preparer);
    expect(await screen.findByRole('button', { name: 'Make a payment run' })).toBeTruthy();
    expect(screen.queryByText('Leave payments out of this run')).toBeNull();
  });
});

describe('a payment run', () => {
  const paysAgain = {
    requestId: id(12),
    cameBackOn: '2026-12-15',
    reason: 'account_closed',
  } as const;

  it('warns whoever approves it that a payment goes back to the account it came back from', async () => {
    const submitted = (sameDetails: boolean) =>
      run({
        status: 'submitted',
        approval: approval(),
        items: run().items.map((item) => ({
          ...item,
          newAccount: false,
          sameDetailsElsewhere: false,
          paysAgain: { ...paysAgain, sameDetails },
        })),
      });
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: submitted(true) } });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText('Bank details a payment came back from')).toBeTruthy();
    expect(
      screen.getByText(/^1 payment in this run goes to the same bank details the bank sent it/),
    ).toBeTruthy();
    expect(screen.getByText('Same details it came back from')).toBeTruthy();
    expect(
      screen.getByText('Pays again what came back on 15 December 2026: the account is closed.'),
    ).toBeTruthy();
    expect(screen.getByText(/Check with the payee before the run goes any further\./)).toBeTruthy();
  });

  it('says who was in an earlier payment file, and what a payee is called now (#1130, #1142)', async () => {
    const items = run().items.map((item) => ({
      ...item,
      payeeNameNow: 'Riverside Trading Ltd',
      earlierFile: { runId: id(21), savedAt: '2026-11-20T09:00:00.000Z' },
    }));
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: run({ status: 'submitted', approval: approval(), items }),
      },
    });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText('Already in an earlier payment file')).toBeTruthy();
    expect(screen.getByText(/paying this run pays it twice/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'a run that was cancelled' }).getAttribute('href'),
    ).toContain(`/payments/runs/${id(21)}`);
    expect(
      screen.getByText(/^Riverside Trust is now called Riverside Trading Ltd\. Check that/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
  });

  it('warns whoever approves of a payee on the sanctions list, confirmed or not settled', async () => {
    const shows = async (sanctions: string | null, status = 'submitted') => {
      cleanup();
      const items = run().items.map((item) => ({ ...item, sanctions }));
      stubFetch({
        [`GET /runs/${RUN}`]: {
          status: 200,
          body: run({ items, status, approval: approval({ approvals: 1 }) }),
        },
      });
      open(`/payments/runs/${RUN}`, approver);
      expect((await screen.findAllByText('Riverside Trust')).length).toBeGreaterThan(0);
    };
    await shows('confirmed');
    expect(screen.getAllByText('Confirmed sanctions match').length).toBeGreaterThan(0);
    expect(screen.getByText(/Riverside Trust matches the sanctions list/)).toBeTruthy();
    await shows('possible');
    expect(screen.getAllByText('Possible sanctions match').length).toBeGreaterThan(0);
    expect(screen.getByText(/nobody has decided yet/)).toBeTruthy();
    await shows(null);
    expect(screen.queryByText(/sanctions/)).toBeNull();
  });

  it('says that new bank details wait for approval, and who else has to approve (#1136, #1138)', async () => {
    const items = run().items.map((item) => ({ ...item, changeWaiting: true }));
    const held = (approvers: string[]) => [
      { payeePartyId: id(1), payeeName: 'Riverside Trust', approvers },
    ];
    const at = (change: object) => ({
      [`GET /runs/${RUN}`]: { status: 200, body: run({ items, ...change }) },
    });
    const waiting = { status: 'submitted', approval: approval({ approvals: 1 }) };
    stubFetch(at({ ...waiting, heldUpBy: held(['Bea Example', 'Cal Example']) }));
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText('New bank details are waiting for approval')).toBeTruthy();
    expect(screen.getByText('Who approves this run matters')).toBeTruthy();
    expect(
      screen.getByText(/last approval has to come from Bea Example or Cal Example/),
    ).toBeTruthy();
    cleanup();

    stubFetch(at({ ...waiting, heldUpBy: held([]) }));
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText(/nobody else can approve a run that pays them/)).toBeTruthy();
    cleanup();

    stubFetch(
      at({
        status: 'approved',
        releaseProblem: 'approvers_not_independent',
        heldUpBy: held(['Bea Example']),
      }),
    );
    open(
      `/payments/runs/${RUN}`,
      session(['finance.payments.read', 'finance.payment_runs.release']),
    );
    expect(await screen.findByText('This run cannot be released')).toBeTruthy();
    expect(screen.getByText(/ask Bea Example to be one of its approvers/)).toBeTruthy();
    expect(screen.getByText(/has to cancel this run and make it again/)).toBeTruthy();
  });

  it('keeps what a cancelled run held, and says so where an old one kept nothing', async () => {
    stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: run({ status: 'cancelled' }) },
      [`GET /runs/${id(21)}`]: {
        status: 200,
        body: run({ id: id(21), status: 'cancelled', items: [], itemCount: 0, totalMinor: 0 }),
      },
    });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByText(/The payments it held are not listed/)).toBeNull();
    cleanup();
    open(`/payments/runs/${id(21)}`, approver);
    expect(await screen.findByText(/The payments it held are not listed/)).toBeTruthy();
  });

  it('does not tell someone to stop a run going further once its file is released', async () => {
    const released = run({
      status: 'released',
      releasedAt: '2026-12-02T09:00:00.000Z',
      releaseCount: 1,
      items: run().items.map((item) => ({
        ...item,
        newAccount: false,
        sameDetailsElsewhere: false,
        paysAgain: { ...paysAgain, sameDetails: true },
      })),
    });
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: released } });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText('Bank details a payment came back from')).toBeTruthy();
    expect(screen.queryByText(/before the run goes any further/)).toBeNull();
    expect(
      screen.getByText(/If it has not gone to your bank yet, check with the payee/),
    ).toBeTruthy();
  });

  it('wraps a long payee name, so the account and amount beside it stay in view', async () => {
    const long = 'Brantmoorwomensnetworkforcommunityresilienceandwellbeinglearningpartnership';
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: run({ items: run().items.map((item) => ({ ...item, payeeName: long })) }),
      },
    });
    open(`/payments/runs/${RUN}`, approver);
    const [name] = await screen.findAllByRole('link', { name: long });
    expect(name?.className).toContain('wrap-break-word');
    expect(name?.parentElement?.className).toContain('whitespace-normal');
    expect(name?.parentElement?.className).toContain('max-w-96');
  });

  it('says the file is out, not that it waits for release, to someone who cannot release', async () => {
    const released = run({ status: 'released', releaseProblem: null });
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: released } });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText(/^The payment file is out\./)).toBeTruthy();
    expect(screen.queryByText(/waiting for someone who can release/)).toBeNull();
  });

  it('says only that it pays again once the bank details have changed', async () => {
    const items = run().items.map((item) => ({
      ...item,
      paysAgain: { ...paysAgain, sameDetails: false },
    }));
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: run({ items }) } });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByText(/^Pays again what came back on/)).toBeTruthy();
    expect(screen.queryByText('Bank details a payment came back from')).toBeNull();
    expect(screen.queryByText('Same details it came back from')).toBeNull();
  });

  it('is sent for approval by the member who made it', async () => {
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: run() },
      [`POST /runs/${RUN}/submit`]: {
        status: 200,
        body: run({ status: 'submitted', approval: approval({ canDecide: false }) }),
      },
    });
    open(`/payments/runs/${RUN}`, preparer);
    expect(await screen.findByText('First payment to this account')).toBeTruthy();
    expect(
      screen.getByText(/^Check the payments in this run, then send it for approval\./),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    // What the action did shows as a notice with a tick, inside the live region that reads it out.
    const said = await screen.findByText('Payment run sent for approval.');
    expect(said.closest('[data-part="notice"]')?.getAttribute('data-tone')).toBe('success');
    expect(said.closest('[role="status"]')).toBeTruthy();
    expect(screen.getByText('0 of 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
    expect(sent.at(-1)?.key).toBe(`POST /runs/${RUN}/submit`);
  });

  it('leaves one payment out of a draft, and keeps the last one in (#731)', async () => {
    const second = {
      ...run().items[0],
      requestId: id(11),
      payeeName: 'Hilltop Club',
      amountMinor: 220_000,
      newAccount: false,
      sameDetailsElsewhere: false,
    };
    const two = run({ itemCount: 2, totalMinor: 470_000, items: [...run().items, second] });
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: two },
      [`POST /runs/${RUN}/payments/${id(11)}/leave-out`]: { status: 200, body: run() },
    });
    open(`/payments/runs/${RUN}`, preparer);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: 'Leave out the payment of £2,200 to Hilltop Club',
      }),
    );
    expect(
      await screen.findByText(
        'The payment of £2,200 to Hilltop Club is left out of this run. It is waiting for another run.',
      ),
    ).toBeTruthy();
    expect(sent.at(-1)?.key).toBe(`POST /runs/${RUN}/payments/${id(11)}/leave-out`);
    // One payment is left, and a run with nothing in it is cancelled instead.
    expect(screen.queryByRole('button', { name: /^Leave out/ })).toBeNull();
  });

  it('offers to leave a payment out only to a preparer, and only while the run is a draft', async () => {
    const items = [...run().items, { ...run().items[0], requestId: id(11) }];
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: run({ itemCount: 2, items }) } });
    open(`/payments/runs/${RUN}`, approver);
    expect(await screen.findByRole('table', { name: 'What this run pays' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Leave out/ })).toBeNull();

    vi.unstubAllGlobals();
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: run({ status: 'submitted', itemCount: 2, items, approval: approval() }),
      },
    });
    open(`/payments/runs/${RUN}`, preparer);
    expect(await screen.findByText('0 of 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Leave out/ })).toBeNull();
  });

  it('tells another preparer that its maker sends it', async () => {
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: run({ createdBy: id(901) }) } });
    open(`/payments/runs/${RUN}`, preparer);
    expect(
      await screen.findByText('The person who made this run sends it for approval.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
  });

  it('is approved, or rejected with a reason, by an approver', async () => {
    const submitted = run({ status: 'submitted', createdBy: id(901), approval: approval() });
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: submitted },
      [`POST /runs/${RUN}/approve`]: {
        status: 200,
        body: { ...submitted, approval: approval({ approvals: 1, canDecide: false }) },
      },
    });
    open(`/payments/runs/${RUN}`, approver);
    await userEvent.click(await screen.findByRole('button', { name: 'Reject this run' }));
    expect(
      (await screen.findAllByText('Choose why you are rejecting this run.')).length,
    ).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Approve this run' }));
    expect(
      await screen.findByText('Your approval is recorded. The run needs another approver.'),
    ).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve this run' })).toBeNull();
    expect(sent.map(({ key }) => key)).toEqual([`GET /runs/${RUN}`, `POST /runs/${RUN}/approve`]);
  });

  it('says it needs somebody who holds the authority, with no button, where the approver does not (#1187)', async () => {
    const waiting = approval({ canDecide: false, needsAuthority: true });
    const submitted = run({ status: 'submitted', createdBy: id(901), approval: waiting });
    stubFetch({ [`GET /runs/${RUN}`]: { status: 200, body: submitted } });
    open(`/payments/runs/${RUN}`, approver);
    expect(
      await screen.findByText(
        'This run needs the approval of someone who holds the delegated authority for its total, which you do not.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve this run' })).toBeNull();
  });

  it('saves the payment file on release and is then recorded as paid', async () => {
    const approved = run({
      status: 'approved',
      createdBy: id(901),
      approval: approval({ status: 'approved', approvals: 2, canDecide: false }),
      releaseProblem: null,
      people: {
        madeBy: 'Ann Example',
        approvedBy: ['Bea Example', 'Cal Example'],
        releasedBy: null,
        paidBy: null,
      },
    });
    const released = {
      ...approved,
      status: 'released',
      releasedAt: '2026-12-02T09:00:00.000Z',
      releaseCount: 1,
      fileSha256: 'ab'.repeat(32),
      people: { ...approved.people, releasedBy: 'Dee Example' },
    };
    let reads = 0;
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: () => ({ status: 200, body: reads++ === 0 ? approved : released }),
      [`POST /runs/${RUN}/release`]: {
        status: 200,
        body: { fileName: 'payments.csv', csv: 'a,b\n', sha256: 'ab'.repeat(32), releaseCount: 1 },
      },
      [`POST /runs/${RUN}/paid`]: {
        status: 200,
        body: {
          ...released,
          status: 'paid',
          paidOn: '2026-12-03',
          people: { ...released.people, paidBy: 'Dee Example' },
        },
      },
    });
    const saved: string[] = [];
    // jsdom has neither, and the page's own code needs the rest of URL as it is.
    Object.assign(URL, {
      createObjectURL: () => 'blob:payments',
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    open(`/payments/runs/${RUN}`, releaser);
    await userEvent.click(await screen.findByRole('button', { name: 'Release the payment file' }));
    expect(
      await screen.findByText(
        'Payment file payments.csv saved. Upload it to your bank as it is. Saving it from a spreadsheet takes the zeros off the start of sort codes and account numbers.',
      ),
    ).toBeTruthy();
    expect(saved).toEqual(['payments.csv']);
    expect(screen.getByText('ab'.repeat(32))).toBeTruthy();

    const day = screen.getByRole('textbox', { name: 'Day' });
    await userEvent.clear(day);
    await userEvent.type(day, '3');
    await userEvent.clear(screen.getByRole('textbox', { name: 'Month' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Month' }), '12');
    await userEvent.clear(screen.getByRole('textbox', { name: 'Year' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Year' }), '2026');
    await userEvent.click(screen.getByRole('button', { name: 'Record as paid' }));
    expect(await screen.findByText('Payment run recorded as paid.')).toBeTruthy();
    expect(screen.getByText('Bea Example and Cal Example')).toBeTruthy();
    expect(screen.getByText(/^2 December 2026.* by Dee Example$/)).toBeTruthy();
    expect(screen.getByText('3 December 2026, recorded by Dee Example')).toBeTruthy();
    expect(sent.at(-1)).toEqual({ key: `POST /runs/${RUN}/paid`, body: { paidOn: '2026-12-03' } });
    expect(screen.getByRole('link', { name: 'Remittance advice' }).getAttribute('href')).toBe(
      `/payments/runs/${RUN}/remittance`,
    );
  });

  it('records a payment the bank sent back, and undoes it (#285)', async () => {
    const paid = run({
      status: 'paid',
      createdBy: id(901),
      paidOn: '2026-12-03',
      releaseProblem: null,
      releasedAt: '2026-12-02T09:00:00.000Z',
      releaseCount: 1,
    });
    const [item] = paid.items;
    if (item === undefined) throw new Error('The run has no payment.');
    const back = {
      ...paid,
      items: [
        {
          ...item,
          cameBack: { on: today(), reason: 'account_closed', note: '', againId: id(11) },
        },
      ],
    };
    let reads = 0;
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: () => ({ status: 200, body: [paid, back, paid][reads++] ?? paid }),
      [`GET /runs/${RUN}/history`]: { status: 200, body: { events: [], nextCursor: null } },
      [`POST /requests/${id(10)}/return`]: {
        status: 200,
        body: {
          returned: request(10, { status: 'returned', paidOn: '2026-12-03' }),
          again: request(11),
        },
      },
      [`POST /requests/${id(10)}/return/undo`]: {
        status: 200,
        body: request(10, { status: 'paid', paidOn: '2026-12-03' }),
      },
    });
    open(`/payments/runs/${RUN}`, releaser);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record a payment that came back' }),
    );
    expect(screen.queryByRole('button', { name: /^Undo/u })).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: 'Record a payment that came back' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record it came back' }));
    expect(await within(dialog).findAllByText('Choose which payment came back.')).not.toHaveLength(
      0,
    );
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Which payment came back?' }),
      within(dialog).getByRole('option', { name: /^Riverside Trust, £/u }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record it came back' }));
    expect(
      await within(dialog).findAllByText('Choose why the bank sent the payment back.'),
    ).not.toHaveLength(0);
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Why did the bank send it back?' }),
      'account_closed',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record it came back' }));
    expect(
      await screen.findByText(
        "Riverside Trust's payment is recorded as come back. It is waiting to be paid again.",
      ),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST /requests/${id(10)}/return`)?.body).toEqual({
      returnedOn: today(),
      reason: 'account_closed',
      note: '',
    });
    expect(screen.getByText('Came back', { selector: 'span' })).toBeTruthy();
    expect(
      screen.getByText(/^Came back on .*: the account is closed\. Waiting to be paid again\.$/u),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Undo: Riverside Trust came back' }));
    expect(
      await screen.findByText(
        "The return of Riverside Trust's payment is undone. It counts as paid again, and the payment made again is cancelled.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record a payment that came back' })).toBeTruthy();
  });

  it('asks before cancelling a draft run, and says its payments go back to waiting', async () => {
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: run() },
      [`POST /runs/${RUN}/cancel`]: { status: 200, body: run({ status: 'cancelled' }) },
    });
    open(`/payments/runs/${RUN}`, preparer);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel this run' }));
    const asked = await screen.findByRole('dialog', { name: 'Cancel this payment run?' });
    expect(asked.textContent).toContain('Its payments go back to waiting to be paid.');
    // Nothing is cancelled until the question is answered.
    expect(sent.map(({ key }) => key)).not.toContain(`POST /runs/${RUN}/cancel`);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the run' }));
    expect(
      await screen.findByText('Payment run cancelled. Its payments are waiting again.'),
    ).toBeTruthy();
    expect(sent.at(-1)?.key).toBe(`POST /runs/${RUN}/cancel`);
  });

  it('asks before cancelling a run whose payment file is saved, and keeps it on second thoughts', async () => {
    const released = run({
      status: 'released',
      createdBy: id(901),
      approval: approval({ status: 'approved', approvals: 2, canDecide: false }),
      releaseProblem: null,
      releasedAt: '2026-12-02T09:00:00.000Z',
      releaseCount: 1,
    });
    const sent = stubFetch({
      [`GET /runs/${RUN}`]: { status: 200, body: released },
      [`POST /runs/${RUN}/cancel`]: { status: 200, body: { ...released, status: 'cancelled' } },
    });
    open(`/payments/runs/${RUN}`, preparer);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel this run' }));
    const asked = await screen.findByRole('dialog', {
      name: 'Cancel a run whose payment file is saved?',
    });
    expect(asked.textContent).toContain('could be paid twice');
    await userEvent.click(screen.getByRole('button', { name: 'Keep the run' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.map(({ key }) => key)).not.toContain(`POST /runs/${RUN}/cancel`);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel this run' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel the run' }));
    expect(
      await screen.findByText('Payment run cancelled. Its payments are waiting again.'),
    ).toBeTruthy();
    expect(sent.at(-1)?.key).toBe(`POST /runs/${RUN}/cancel`);
  });

  it('says why an approved run cannot be released, and offers no release', async () => {
    stubFetch({
      [`GET /runs/${RUN}`]: {
        status: 200,
        body: run({
          status: 'approved',
          createdBy: id(901),
          approval: approval({ status: 'approved', approvals: 1, requiredApprovals: 1 }),
          releaseProblem: 'approvers_not_independent',
        }),
      },
    });
    open(`/payments/runs/${RUN}`, releaser);
    expect(await screen.findByText('This run cannot be released')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Release the payment file' })).toBeNull();
  });
});

describe("a payee's bank details", () => {
  const list = (versions: unknown[]) => ({
    payeePartyId: PAYEE,
    payeeName: 'Riverside Trust',
    versions,
  });
  const detailsPath = `/payees/${PAYEE}/bank-details`;

  it('are entered by one member, who cannot approve them', async () => {
    const mine = version({ proposedBy: id(900), approval: approval({ canDecide: false }) });
    let reads = 0;
    const sent = stubFetch({
      [`GET ${detailsPath}`]: () => ({ status: 200, body: list(reads++ === 0 ? [] : [mine]) }),
      [`POST ${detailsPath}`]: { status: 201, body: mine },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.propose']));
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Name on the account' }),
      'Riverside Trust',
    );
    await userEvent.type(screen.getByRole('textbox', { name: /Sort code/ }), '12-34-56');
    await userEvent.type(screen.getByRole('textbox', { name: /Account number/ }), '12345678');
    await userEvent.click(screen.getByRole('button', { name: 'Save bank details' }));
    expect(await screen.findByRole('heading', { name: 'Account ending 5678' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${detailsPath}`)?.body).toEqual({
      kind: 'uk',
      accountName: 'Riverside Trust',
      sortCode: '12-34-56',
      accountNumber: '12345678',
      rollNumber: '',
    });
    expect(screen.getByRole('button', { name: 'Withdraw these details' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve these details' })).toBeNull();
  });

  it('keep the form folded while details are in use, and open it on request (#302)', async () => {
    const inUse = version({ status: 'active', approvedAt: '2026-12-02T09:00:00.000Z' });
    stubFetch({ [`GET ${detailsPath}`]: { status: 200, body: list([inUse]) } });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.propose']));

    const open_ = await screen.findByRole('button', { name: 'Enter new bank details' });
    expect(screen.getByRole('heading', { name: 'Change bank details' })).toBeTruthy();
    expect(screen.getByText(/Take the details from the payee/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Name on the account' })).toBeNull();

    await userEvent.click(open_);
    expect(screen.getByRole('textbox', { name: 'Name on the account' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /UK account/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Name on the account' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Enter new bank details' }),
    );
  });

  it('show the form straight away for a payee whose only details were turned down', async () => {
    stubFetch({
      [`GET ${detailsPath}`]: { status: 200, body: list([version({ status: 'rejected' })]) },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.propose']));
    expect(await screen.findByRole('textbox', { name: 'Name on the account' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enter new bank details' })).toBeNull();
  });

  it('take an IBAN for an account abroad, with no sort code asked for', async () => {
    const mine = version({
      kind: 'iban',
      country: 'DE',
      bic: 'COBADEFFXXX',
      accountLast4: '3000',
      proposedBy: id(900),
      approval: approval({ canDecide: false }),
    });
    let reads = 0;
    const sent = stubFetch({
      [`GET ${detailsPath}`]: () => ({ status: 200, body: list(reads++ === 0 ? [] : [mine]) }),
      [`POST ${detailsPath}`]: { status: 201, body: mine },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.propose']));
    await userEvent.click(await screen.findByRole('radio', { name: /Account with an IBAN/ }));
    expect(screen.queryByRole('textbox', { name: /Sort code/ })).toBeNull();
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Name on the account' }),
      'Stiftung Beispiel',
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'IBAN' }),
      'DE89 3704 0044 0532 0130 00',
    );
    await userEvent.type(screen.getByRole('textbox', { name: /BIC or SWIFT/ }), 'COBADEFFXXX');
    await userEvent.click(screen.getByRole('button', { name: 'Save bank details' }));
    expect(await screen.findByRole('heading', { name: 'Account ending 3000' })).toBeTruthy();
    expect(screen.getByText('Germany')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${detailsPath}`)?.body).toEqual({
      kind: 'iban',
      accountName: 'Stiftung Beispiel',
      iban: 'DE89 3704 0044 0532 0130 00',
      bic: 'COBADEFFXXX',
    });
  });

  it('are approved by someone else, who says how they checked them', async () => {
    const waiting = version({ sameDetailsElsewhere: true });
    const approved = version({
      status: 'cooling_off',
      approvedAt: '2026-12-02T09:00:00.000Z',
      activeFrom: '2026-12-07T09:00:00.000Z',
      verifiedBy: [id(900)],
      approval: approval({ status: 'approved', approvals: 1, requiredApprovals: 1 }),
    });
    let reads = 0;
    const sent = stubFetch({
      [`GET ${detailsPath}`]: () => ({
        status: 200,
        body: list([reads++ === 0 ? waiting : approved]),
      }),
      [`POST /bank-details/${id(40)}/approve`]: { status: 200, body: approved },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.approve']));
    expect(await screen.findByText('Another payee has used this account')).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: /How did you check these details/ }),
      'phone_on_record',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve these details' }));
    expect(await screen.findByText('Approved, not yet in use')).toBeTruthy();
    expect(sent.find(({ key }) => key.endsWith('/approve'))?.body).toEqual({
      method: 'phone_on_record',
    });
    expect(screen.getByRole('button', { name: 'Stop using these details' })).toBeTruthy();
  });

  it('say so to whoever approves without the permission to see the name', async () => {
    const opens = async (permissions: Parameters<typeof session>[0]) => {
      cleanup();
      stubFetch({
        [`GET ${detailsPath}`]: {
          status: 200,
          body: list([version({ approval: approval(), accountName: null })]),
        },
      });
      open(`/payments/payees/${PAYEE}`, session(permissions));
      expect(await screen.findByText(/Fairfold does not tell the payee/)).toBeTruthy();
    };
    const hidden = 'Your role does not show the name on the account';
    await opens(['finance.bank_details.approve']);
    expect(screen.getByText(hidden)).toBeTruthy();
    await opens(['finance.bank_details.approve', 'finance.account_names.read']);
    expect(screen.queryByText(hidden)).toBeNull();
  });

  it('show the name on the account to whoever approves, and say when it is not the payee’s (#1145, #1140)', async () => {
    const opens = async (accountName: string | null) => {
      cleanup();
      stubFetch({
        [`GET ${detailsPath}`]: {
          status: 200,
          body: list([version({ approval: approval(), accountName })]),
        },
      });
      open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.approve']));
      expect(await screen.findByText(/Fairfold does not tell the payee/)).toBeTruthy();
    };
    const differs = 'The name on the account is not the payee’s name';
    await opens('Insider Ltd');
    expect(screen.getByText(differs)).toBeTruthy();
    expect(screen.getByText('Insider Ltd')).toBeTruthy();
    // Capitals and marks are no difference.
    await opens('RIVERSIDE  TRUST.');
    expect(screen.getByText('RIVERSIDE TRUST.')).toBeTruthy();
    expect(screen.queryByText(differs)).toBeNull();
    await opens(null);
    expect(screen.queryByText('Name on the account')).toBeNull();
  });

  it('can be stopped while they are in use, with what to do about a payment already sent (#472)', async () => {
    const sent = stubFetch({
      [`GET ${detailsPath}`]: { status: 200, body: list([version({ status: 'active' })]) },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.approve']));
    expect(await screen.findByRole('button', { name: 'Stop using these details' })).toBeTruthy();
    expect(screen.getByText(/already gone to your bank, speak to the bank/)).toBeTruthy();
    expect(sent.every(({ key }) => key.startsWith('GET '))).toBe(true);
  });

  it('are stopped only after a question that names the account (#490)', async () => {
    const stop = `POST /bank-details/${id(40)}/stop`;
    const sent = stubFetch({
      [`GET ${detailsPath}`]: { status: 200, body: list([version({ status: 'active' })]) },
      [stop]: { status: 200, body: version({ status: 'closed' }) },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.approve']));
    const reason = await screen.findByRole('combobox', { name: /Stop these details being used/ });
    const choice = [...reason.querySelectorAll('option')].at(-1)?.value ?? '';
    await userEvent.selectOptions(reason, choice);
    await userEvent.click(screen.getByRole('button', { name: 'Stop using these details' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Stop using the account ending 5678?',
    });
    expect(sent.every(({ key }) => key.startsWith('GET '))).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop using them' }));
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === stop)).toHaveLength(1);
    });
  });

  it('say why they were not stopped, once whoever asked has confirmed who they are', async () => {
    const refusal = 'These details are stopped already.';
    const again = 'Confirm it is you again, then try again.';
    const problem = { type: 'about:blank', title: 'Refused', requestId: 'req_test' };
    let asked = 0;
    const member = session(['finance.bank_details.approve']);
    const held = { ...member.activeMembership, roles: ['payments_approver'] };
    const confirmed = {
      ...member,
      app: 'console',
      user: { id: id(901), email: 'ada@example.org' },
      recentAuthUntil: member.expiresAt,
      activeMembership: held,
      memberships: [held],
    };
    stubFetch({
      [`GET ${detailsPath}`]: { status: 200, body: list([version({ status: 'active' })]) },
      [`POST /bank-details/${id(40)}/stop`]: () =>
        asked++ === 0
          ? { status: 403, body: { ...problem, status: 403, detail: again } }
          : { status: 409, body: { ...problem, status: 409, detail: refusal } },
      'POST /api/auth/step-up': { status: 200, body: confirmed },
    });
    open(`/payments/payees/${PAYEE}`, member);
    const reason = await screen.findByRole('combobox', { name: /Stop these details being used/ });
    const choice = [...reason.querySelectorAll('option')].at(-1)?.value ?? '';
    await userEvent.selectOptions(reason, choice);
    await userEvent.click(screen.getByRole('button', { name: 'Stop using these details' }));
    const question = { name: 'Stop using the account ending 5678?' };
    const dialog = await screen.findByRole('dialog', question);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop using them' }));
    await userEvent.type(await screen.findByLabelText(/Password/), 'a synthetic password');
    await userEvent.type(screen.getByLabelText(/code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /Confirm|Continue/ }));

    const still = await screen.findByRole('dialog', question);
    expect(await within(still).findByText(refusal)).toBeTruthy();
  });

  it('are shown whole only on request', async () => {
    const sent = stubFetch({
      [`GET ${detailsPath}`]: { status: 200, body: list([version({ status: 'active' })]) },
      [`POST /bank-details/${id(40)}/reveal`]: {
        status: 200,
        body: {
          id: id(40),
          kind: 'uk',
          country: 'GB',
          accountName: 'Riverside Trust',
          sortCode: '123456',
          accountNumber: '12345678',
          rollNumber: '',
          iban: '',
          bic: '',
          bankCode: '',
        },
      },
    });
    open(`/payments/payees/${PAYEE}`, session(['finance.bank_details.reveal']));
    expect(await screen.findByRole('heading', { name: 'Account ending 5678' })).toBeTruthy();
    expect(screen.queryByText('12345678')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Show the full details/ }));
    expect(await screen.findByText('12345678')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Hide the full details' }));
    await waitFor(() => {
      expect(screen.queryByText('12345678')).toBeNull();
    });
    expect(sent.filter(({ key }) => key.endsWith('/reveal'))).toHaveLength(1);
  });
});
