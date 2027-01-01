// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  DataTable,
  EmptyState,
  ErrorSummary,
  Link,
  LinkButton,
  Notice,
  PageHeader,
  Panel,
  useCan,
  useLoad,
  useNavigate,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  GIFT_AID_CURRENCY,
  SMALL_CLAIM_YEARS,
  SMALL_DONATION_MINOR,
  SMALL_TIMES_GIFT_AID,
  SMALL_YEAR_MINOR,
} from '../contracts/index.ts';
import type { SmallDonations, SmallYear } from '../contracts/index.ts';
import { StartDialog } from './claims/StartDialog.tsx';
import { chooseSmallDonations, loadSmallDonations } from './loaders.ts';
import { FundraisingScreen } from './parts.tsx';
import { claimPath, FUNDRAISING_PATH, GIFT_AID_PATH, PAY_IN_PATH, SETTINGS_PATH } from './paths.ts';
import { count, formatDate, money, taxYearName } from './words.ts';

const TITLE = 'Small cash donations';

const pounds = (amountMinor: number) => money(amountMinor, GIFT_AID_CURRENCY);

const columns: readonly Column<SmallYear>[] = [
  {
    key: 'year',
    header: 'Tax year',
    rowHeader: true,
    cell: (row) => (
      <>
        {taxYearName(row.taxYear)}
        <span className="block text-sm font-normal text-muted">
          claim by {formatDate(row.claimBy)}
        </span>
      </>
    ),
  },
  {
    key: 'eligible',
    header: 'Donations that count',
    align: 'end',
    cell: (row) => (
      <>
        {pounds(row.eligibleMinor)}
        {row.unbankedMinor > 0 && (
          <span className="block text-sm text-muted">
            {pounds(row.unbankedMinor)} more to pay in
          </span>
        )}
      </>
    ),
  },
  {
    key: 'giftAid',
    header: 'Gift Aid claimed on',
    align: 'end',
    cell: (row) => pounds(row.giftAidMinor),
  },
  {
    key: 'limit',
    header: 'Most you can claim on',
    align: 'end',
    cell: (row) => pounds(row.limitMinor),
  },
  {
    key: 'claimed',
    header: 'Claimed on before',
    align: 'end',
    cell: (row) => pounds(row.claimedMinor),
  },
  {
    key: 'can',
    header: 'Can claim on now',
    align: 'end',
    cell: (row) => (
      <>
        <span className="font-semibold">{pounds(row.canClaimMinor)}</span>
        <span className="block text-sm text-muted">{pounds(row.taxMinor)} from HMRC</span>
      </>
    ),
  },
];

function Years({ small: { years, draft } }: { small: SmallDonations }) {
  const navigate = useNavigate();
  const step = useStepUp();
  const opened = useOpened(draft ?? { updatedAt: null });
  const canClaim = useCan('fundraising.claims.manage');
  const [starting, setStarting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(years.filter((row) => row.draftMinor > 0).map((row) => String(row.taxYear))),
  );
  const chosen = years.filter((row) => selected.has(String(row.taxYear)));
  const choosing = canClaim && draft !== null;
  const nothing = years.every((row) => row.canClaimMinor === 0);
  const unbanked = years.reduce((sum, row) => sum + row.unbankedGifts, 0);
  const form = useSubmit(['taxYears'], async () => {
    if (draft === null) return;
    const claim = await step.run(() =>
      opened((options) =>
        chooseSmallDonations(
          draft.id,
          chosen.map(({ taxYear }) => taxYear),
          options,
        ),
      ),
    );
    if (claim !== null) navigate(claimPath(claim.id));
  });
  const over = years.filter((row) => row.claimedMinor + row.draftMinor > row.limitMinor);
  return (
    <>
      {over.length > 0 && (
        <Notice tone="warning" title="More was claimed on than a year now allows">
          {over
            .map(
              (row) =>
                `${taxYearName(row.taxYear)}: ${pounds(row.claimedMinor + row.draftMinor - row.limitMinor)} over.`,
            )
            .join(' ')}{' '}
          Gift Aid donations in that year were paid back after the claim. Tell HMRC, or take the
          year off the claim if you have not sent it.
        </Notice>
      )}
      {unbanked > 0 && (
        <Notice tone="info" title={`${count(unbanked, 'donation')} not paid in yet`}>
          HMRC only counts cash that reached a bank account in the United Kingdom.{' '}
          <Link to={PAY_IN_PATH}>Record what was paid in</Link>
        </Notice>
      )}
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <Panel title="Tax years you can still claim for">
          <div id="taxYears" tabIndex={-1} className="flex flex-col gap-3">
            {choosing && (
              <p role="status" className="text-body text-ink">
                {chosen.length === 0
                  ? `Tick each tax year to put on claim ${String(draft.number)}.`
                  : `${pounds(chosen.reduce((sum, row) => sum + row.taxMinor, 0))} from HMRC on the tax years chosen`}
              </p>
            )}
            <DataTable
              caption="Tax years, latest first"
              captionHidden
              columns={columns}
              rows={years}
              rowKey={(row) => String(row.taxYear)}
              selection={
                choosing
                  ? {
                      selected,
                      onSelectedChange: setSelected,
                      label: (row: SmallYear) => `Choose ${taxYearName(row.taxYear)}`,
                      selectable: (row: SmallYear) => row.canClaimMinor > 0,
                    }
                  : undefined
              }
            />
          </div>
        </Panel>
        {choosing ? (
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Put them on claim {String(draft.number)}
            </Button>
            <Link to={claimPath(draft.id)}>Back to the claim</Link>
          </div>
        ) : (
          canClaim &&
          !nothing && (
            <div>
              <Button
                variant="primary"
                onClick={() => {
                  setStarting(true);
                }}
              >
                Start a claim
              </Button>
            </div>
          )
        )}
      </form>
      {!canClaim && !nothing && (
        <Notice tone="info" title="You cannot claim on these">
          <AccessAdvice>
            Whoever makes your organisation’s Gift Aid claims can. If nobody does yet, ask an
            administrator.
          </AccessAdvice>
        </Notice>
      )}
      {starting && (
        <StartDialog
          onClose={() => {
            setStarting(false);
          }}
        />
      )}
      {step.dialog}
    </>
  );
}

/** What can be claimed on small donations, which need no declaration, and why no more. */
export default function SmallDonationsPage() {
  const { state, retry } = useLoad(loadSmallDonations);
  const canSet = useCan('fundraising.settings.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Claim on cash and contactless donations without a declaration."
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gift Aid', to: GIFT_AID_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading small donations" retry={retry}>
        {(small) =>
          small.on ? (
            <Years key={small.draft?.id ?? 'none'} small={small} />
          ) : (
            <EmptyState
              title="You are not claiming on small donations"
              action={
                canSet && (
                  <LinkButton to={SETTINGS_PATH} variant="primary">
                    Switch it on in settings
                  </LinkButton>
                )
              }
            >
              {canSet
                ? 'Choose which ways of giving count, and Fairfold works out what you can claim.'
                : 'Someone who can change the Fundraising settings can switch it on.'}
            </EmptyState>
          )
        }
      </WhenLoaded>
      <Panel title="What HMRC allows">
        <ul className="flex max-w-prose list-disc flex-col gap-2 pl-5 text-body text-ink">
          <li>
            Each donation is {pounds(SMALL_DONATION_MINOR)} or less, in cash or by contactless card,
            and has no Gift Aid declaration. A tin or a bucket can come to more.
          </li>
          <li>
            In a tax year, which starts on 6 April, you can claim on up to{' '}
            {pounds(SMALL_YEAR_MINOR)}, and on no more than {SMALL_TIMES_GIFT_AID} times the gifts
            you claim Gift Aid on.
          </li>
          <li>You have {SMALL_CLAIM_YEARS} years from the end of the tax year.</li>
          <li>
            You cannot claim for a year if HMRC charged you a penalty on a Gift Aid claim in that
            year or the one before.
          </li>
          <li>
            Donations collected in a community building have a limit of their own. Fairfold does not
            work that out.
          </li>
        </ul>
        <p className="text-body text-muted">
          <a href="https://www.gov.uk/claim-gift-aid/small-donations-scheme">Read HMRC’s rules</a>
        </p>
      </Panel>
    </FundraisingScreen>
  );
}
