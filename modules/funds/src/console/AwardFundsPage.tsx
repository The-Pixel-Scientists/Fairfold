// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  ErrorSummary,
  FormDialog,
  Link,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { orReadAgain, useOpened } from '@pixel-scientists/ui/tool';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useState } from 'react';

import { fundsRefusals, useStateLabels, useWarningLabels } from '../contracts/index.ts';
import type { FundRow, UseDetail, UsePayment, UseShare } from '../contracts/index.ts';
import { DonorViewPanel } from './DonorViews.tsx';
import { loadAward, loadOpenFunds, saveAward, savePayment } from './loaders.ts';
import { FundsScreen, LinkButton, useParam } from './parts.tsx';
import { AWARDS_PATH, fundPath, FUNDS_PATH } from './paths.ts';
import { SplitEditor, useSplit } from './SplitEditor.tsx';
import { formatDate, money, useNouns, useStateTones } from './words.ts';

type Choice = Pick<FundRow, 'id' | 'name' | 'type' | 'figures' | 'currency'>;

const load = async (awardId: string) => {
  const [award, funds] = await Promise.all([loadAward(awardId), loadOpenFunds()]);
  return { award, funds };
};

/** The funds to offer: open ones in the award's currency, and any the award already draws on. */
function offered(
  funds: readonly FundRow[],
  shares: readonly UseShare[],
  currency: string,
): Choice[] {
  const open = funds.filter((fund) => fund.currency === currency);
  const closed = shares
    .filter((share) => !open.some((fund) => fund.id === share.fundId))
    .map((share) => ({
      id: share.fundId,
      name: share.fundName,
      type: { key: 'closed', label: 'closed', treatment: 'unrestricted' as const },
      currency: currency as Choice['currency'],
      figures: { budgetMinor: null, spentMinor: 0, promisedMinor: 0, freeMinor: null },
    }));
  return [...open, ...closed];
}

const splitFields = (rows: number, prefix = '') =>
  [
    'funds',
    ...Array.from({ length: rows }, (_, index) => [
      `funds.${String(index)}.fundId`,
      `funds.${String(index)}.amountMinor`,
    ]).flat(),
    'reason',
  ].map((field) => prefix + field);

/** The payment's fields, which are in a dialog over the award's own. */
const PAYMENT = 'payment.';

/** The same problem, with its fields named as the payment's. */
const ofPayment = (error: ProblemError) =>
  new ProblemError(error.status, error.detail, {
    ...(error.requestId === null ? {} : { requestId: error.requestId }),
    errors: error.errors.map(({ field, message }) => ({
      field: PAYMENT + field.replace(/^body\./, ''),
      message,
    })),
  });

const stateWords = { spent: 'Paid', promised: 'Due', returned: 'Paid back' } as const;

function PaymentDialog({
  award,
  payment,
  funds,
  onClose,
  onSaved,
}: {
  award: UseDetail;
  payment: UsePayment;
  funds: readonly FundRow[];
  onClose: () => void;
  onSaved: (award: UseDetail) => void;
}) {
  const split = useSplit(payment.funds, award.currency);
  const [warned, setWarned] = useState(false);
  const opened = useOpened(payment);
  const form = useSubmit(splitFields(split.rows.length, PAYMENT), async () => {
    try {
      onSaved(await opened((options) => savePayment(award.id, payment.id, split.body, options)));
    } catch (error) {
      if (error instanceof Error && error.message === fundsRefusals.warned) setWarned(true);
      throw error instanceof ProblemError ? ofPayment(error) : error;
    }
  });
  return (
    <FormDialog
      title={`Funds for the payment of ${money(payment.amountMinor, award.currency)} on ${formatDate(payment.on)}`}
      description="Only for when this payment comes from different funds than the rest. The funds must add up to the payment."
      submit="Save funds"
      form={form}
      onClose={onClose}
    >
      <div id={`${PAYMENT}funds`} tabIndex={-1}>
        <SplitEditor
          split={split}
          funds={offered(funds, payment.funds, award.currency)}
          currency={award.currency}
          totalMinor={payment.amountMinor}
          awardId={null}
          errorFor={form.errorFor}
          warned={warned}
          prefix={PAYMENT}
        />
      </div>
    </FormDialog>
  );
}

function Award({ loaded }: { loaded: Awaited<ReturnType<typeof load>> }) {
  const [award, setAward] = useState(loaded.award);
  const [paymentOpen, setPaymentOpen] = useState<UsePayment | null>(null);
  const [warned, setWarned] = useState(false);
  const [viewsChanged, setViewsChanged] = useState(0);
  const canChange = useCan('funds.uses.manage') && !award.closed;
  const opens = useCan(award.use === 'grants' ? 'grants.applications.read' : 'dca.records.read');
  const action = useAction();
  const { noun, amount, open } = useNouns[award.use];
  const split = useSplit(award.funds, award.currency);
  useRecordTitle(`Funds for ${award.name}`);
  const opened = useOpened(loaded.award);
  const form = useSubmit(splitFields(split.rows.length), async () => {
    try {
      setAward(await opened((options) => saveAward(award.id, split.body, options)));
      setWarned(false);
      action.say(`The funds for this ${noun} are saved.`);
    } catch (error) {
      if (error instanceof Error && error.message === fundsRefusals.warned) setWarned(true);
      throw error;
    }
  });
  const total = (state: UsePayment['state']) =>
    award.payments
      .filter((payment) => payment.state === state)
      .reduce((sum, payment) => sum + payment.amountMinor, 0);
  const kept = award.funds.filter((share) => share.warnings.length > 0);

  const columns: readonly Column<UsePayment>[] = [
    { key: 'on', header: 'Date', rowHeader: true, cell: (payment) => formatDate(payment.on) },
    { key: 'state', header: 'State', cell: (payment) => stateWords[payment.state] },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (payment) => money(payment.amountMinor, award.currency),
    },
    {
      key: 'funds',
      header: 'Paid from',
      cell: (payment) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {payment.funds.length === 0
            ? 'No fund'
            : payment.funds
                .map((share) => `${share.fundName} ${money(share.amountMinor, award.currency)}`)
                .join(', ')}
          {payment.own && (
            <span className="mt-1 block">
              <Tag tone="info">Its own funds</Tag>
            </span>
          )}
        </span>
      ),
    },
    ...(canChange
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (payment: UsePayment) => (
              <span className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setPaymentOpen(payment);
                  }}
                >
                  {payment.own ? 'Change' : 'Give it its own funds'}
                  <span className="sr-only"> for the payment on {formatDate(payment.on)}</span>
                </Button>
                {payment.own && (
                  <Button
                    onClick={() =>
                      void action.run(
                        () =>
                          orReadAgain(
                            savePayment(
                              award.id,
                              payment.id,
                              { funds: [], reason: '' },
                              { openedAt: payment.updatedAt },
                            ),
                            async () => {
                              setAward(await loadAward(award.id));
                            },
                          ),
                        (saved) => {
                          setAward(saved);
                          return `This payment now follows the ${noun}.`;
                        },
                      )
                    }
                  >
                    Follow the {noun}
                    <span className="sr-only"> for the payment on {formatDate(payment.on)}</span>
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={`Funds for ${award.name}`}
        eyebrow={<Tag tone={useStateTones[award.state]}>{useStateLabels[award.state]}</Tag>}
        description={award.programme?.title}
        breadcrumbs={[
          { label: 'Fund Accounting', to: FUNDS_PATH },
          { label: 'Awards and projects', to: `${AWARDS_PATH}?show=all` },
          { label: award.name },
        ]}
        actions={opens && <LinkButton to={award.path}>{open}</LinkButton>}
      />
      {action.said}
      <Stats
        label={`This ${noun}`}
        items={[
          {
            label: amount,
            value: money(award.amountMinor, award.currency),
            detail: award.closed ? 'Closed, so this is what was paid' : undefined,
          },
          { label: 'Paid', value: money(total('spent') - total('returned'), award.currency) },
          { label: 'Due', value: money(total('promised'), award.currency) },
          {
            label: 'No payment date yet',
            value: money(award.undatedMinor, award.currency),
          },
        ]}
      />
      {kept.length > 0 && (
        <Notice tone="warning" title="These funds went ahead with a warning">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {kept.map((share) => (
              <li key={share.fundId}>
                <Link to={fundPath(share.fundId)}>{share.fundName}</Link>:{' '}
                {share.warnings.map((warning) => useWarningLabels[warning]).join(' ')}
                {share.reason !== '' && ` Reason given: ${share.reason}`}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <Panel title={`Funds this ${noun} draws on`}>
        {canChange ? (
          <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
            <ErrorSummary key={form.attempt} errors={form.errors} />
            {/* Named by the error summary where a problem is with the funds together. */}
            <div id="funds" tabIndex={-1}>
              <SplitEditor
                split={split}
                funds={offered(loaded.funds, award.funds, award.currency)}
                currency={award.currency}
                totalMinor={award.amountMinor}
                awardId={award.id}
                checkAgain={viewsChanged}
                errorFor={form.errorFor}
                warned={warned}
              />
            </div>
            <div>
              <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
                Save funds
              </Button>
            </div>
          </form>
        ) : award.funds.length === 0 ? (
          <p className="text-body text-muted">No fund has been chosen for this {noun}.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-body text-ink">
            {award.funds.map((share) => (
              <li key={share.fundId}>
                <Link to={fundPath(share.fundId)}>{share.fundName}</Link>{' '}
                {money(share.amountMinor, award.currency)}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <DonorViewPanel
        submissionId={award.id}
        onChanged={() => {
          setViewsChanged((count) => count + 1);
        }}
      />
      <Panel title="Payments">
        <p className="text-body text-muted">
          Each payment is shared between the {noun}'s funds in proportion, unless you give it funds
          of its own.
        </p>
        <DataTable
          caption={`This ${noun}'s payments and the funds each comes from`}
          captionHidden
          columns={columns}
          rows={award.payments}
          rowKey={(payment) => payment.id}
          empty={<p className="text-body text-muted">No payments are scheduled yet.</p>}
        />
      </Panel>
      {paymentOpen !== null && (
        <PaymentDialog
          key={paymentOpen.id}
          award={award}
          payment={paymentOpen}
          funds={loaded.funds}
          onClose={() => {
            setPaymentOpen(null);
          }}
          onSaved={(saved) => {
            setAward(saved);
            setPaymentOpen(null);
            action.say('The funds for this payment are saved.');
          }}
        />
      )}
    </>
  );
}

/** One award or project: the funds it draws on, and the funds each of its payments comes from. */
export default function AwardFundsPage() {
  const awardId = useParam('awardId');
  const { state, retry } = useLoad(load, awardId);
  return (
    <FundsScreen title="Funds for an award or a project">
      <WhenLoaded state={state} label="Loading these funds" retry={retry}>
        {(loaded) => <Award key={loaded.award.id} loaded={loaded} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
