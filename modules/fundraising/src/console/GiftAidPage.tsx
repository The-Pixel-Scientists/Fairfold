// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  AccessAdvice,
  Button,
  DataTable,
  DateField,
  FormDialog,
  Link,
  LinkButton,
  None,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  aidStandingHelp,
  aidStandingLabels,
  claimStatusLabels,
  GIFT_AID_CURRENCY,
} from '../contracts/index.ts';
import type { ClaimRow, GiftAid } from '../contracts/index.ts';
import { loadGiftAid, startClaim } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import {
  FUNDRAISING_PATH,
  claimPath,
  GIFTS_PATH,
  NEW_DECLARATION_PATH,
  SETTINGS_PATH,
  withQuery,
} from './paths.ts';
import { claimTones, count, formatDate, money, today } from './words.ts';

const TITLE = 'Gift Aid';

const pounds = (amountMinor: number) => money(amountMinor, GIFT_AID_CURRENCY);

function StartDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const step = useStepUp();
  const [toOn, setToOn] = useState<string | null>(today());
  const form = useSubmit(['toOn'], async () => {
    const claim = await step.run(() => startClaim(toOn ?? ''));
    if (claim !== null) navigate(claimPath(claim.id));
  });
  return (
    <>
      <FormDialog
        title="Start a claim"
        description="It gathers every gift that is ready, for you to check. Nothing goes to HMRC from here."
        submit="Start claim"
        form={form}
        onClose={onClose}
        paused={step.asking}
      >
        <DateField
          form={form}
          id="toOn"
          label="Claim on gifts up to"
          value={toOn}
          onChange={setToOn}
        />
      </FormDialog>
      {step.dialog}
    </>
  );
}

type Held = GiftAid['held'][number];

const heldColumns: readonly Column<Held>[] = [
  {
    key: 'why',
    header: 'Why',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-64 wrap-anywhere whitespace-normal">
        <Link to={withQuery(GIFTS_PATH, { aid: row.standing })}>
          {aidStandingLabels[row.standing]}
        </Link>
        <span className="block text-sm font-normal text-muted">
          {aidStandingHelp[row.standing]}
        </span>
      </span>
    ),
  },
  { key: 'gifts', header: 'Gifts', align: 'end', cell: (row) => formatNumber(row.gifts) },
  {
    key: 'donors',
    header: 'Donors',
    align: 'end',
    cell: (row) => formatNumber(row.donors),
  },
  { key: 'given', header: 'Given', align: 'end', cell: (row) => pounds(row.donationsMinor) },
  { key: 'tax', header: 'Tax on them', align: 'end', cell: (row) => pounds(row.taxMinor) },
];

const claimColumns: readonly Column<ClaimRow>[] = [
  {
    key: 'number',
    header: 'Claim',
    rowHeader: true,
    cell: (row) => (
      <>
        <Link to={claimPath(row.id)}>Claim {String(row.number)}</Link>
        <span className="block text-sm font-normal text-muted">
          gifts up to {formatDate(row.toOn)}
        </span>
      </>
    ),
  },
  {
    key: 'status',
    header: 'State',
    cell: (row) => <Tag tone={claimTones[row.status]}>{claimStatusLabels[row.status]}</Tag>,
  },
  { key: 'gifts', header: 'Gifts', align: 'end', cell: (row) => formatNumber(row.gifts) },
  { key: 'given', header: 'Given', align: 'end', cell: (row) => pounds(row.donationsMinor) },
  { key: 'tax', header: 'Claimed', align: 'end', cell: (row) => pounds(row.taxMinor) },
  {
    key: 'received',
    header: 'HMRC paid',
    align: 'end',
    cell: (row) =>
      row.receivedMinor === null ? (
        <None words="Not yet" />
      ) : (
        <>
          {pounds(row.receivedMinor)}
          {row.settledOn !== null && (
            <span className="block text-sm text-muted">{formatDate(row.settledOn)}</span>
          )}
        </>
      ),
  },
];

function GiftAidOverview({ aid }: { aid: GiftAid }) {
  const [starting, setStarting] = useState(false);
  const canClaim = useCan('fundraising.claims.manage');
  const canGive = useCan('fundraising.gifts.manage');
  const canSet = useCan('fundraising.settings.manage');
  const { ready, claims } = aid;
  const draft = claims.find(({ status }) => status === 'draft');
  const nothing = ready.gifts === 0 && ready.adjustmentMinor === 0;
  const claimed = claims.filter(({ status }) => status !== 'draft');
  return (
    <>
      <PageHeader
        title={TITLE}
        description="What you can claim back from HMRC, and what is holding the rest up."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          <>
            {canGive && <LinkButton to={NEW_DECLARATION_PATH}>Record a declaration</LinkButton>}
            {canClaim &&
              (draft !== undefined ? (
                <LinkButton to={claimPath(draft.id)} variant="primary">
                  Go on with claim {String(draft.number)}
                </LinkButton>
              ) : (
                !nothing && (
                  <Button
                    variant="primary"
                    onClick={() => {
                      setStarting(true);
                    }}
                  >
                    Start a claim
                  </Button>
                )
              ))}
          </>
        }
      >
        <FundraisingSections />
      </PageHeader>
      {aid.charityName === '' && (
        <Notice tone="warning" title="Say what HMRC knows your charity as">
          A declaration has to name the charity, so none can be recorded until you do.{' '}
          {canSet ? (
            <Link to={SETTINGS_PATH}>Enter it in settings</Link>
          ) : (
            'Ask someone who can change the Fundraising settings.'
          )}
        </Notice>
      )}
      {aid.declarations.unconfirmed > 0 && (
        <Notice
          tone="warning"
          title={`${count(aid.declarations.unconfirmed, 'spoken declaration')} to confirm in writing`}
        >
          Write to the donor, then enter the day you did on their page.{' '}
          <Link to={withQuery(GIFTS_PATH, { aid: 'unconfirmed' })}>See the gifts it holds up</Link>
        </Notice>
      )}
      {!canClaim && (draft !== undefined || !nothing) && (
        <Notice
          tone="info"
          title={
            draft === undefined
              ? 'You cannot start a claim'
              : `Claim ${String(draft.number)} is started, and you cannot change it`
          }
        >
          <AccessAdvice>
            Whoever makes your organisation’s Gift Aid claims can. If nobody does yet, ask an
            administrator.
          </AccessAdvice>
        </Notice>
      )}
      <Stats
        label="Where Gift Aid stands"
        items={[
          {
            label: 'Ready to claim',
            value: pounds(ready.taxMinor),
            detail:
              ready.gifts === 0 ? (
                'Nothing is ready'
              ) : (
                <Link to={withQuery(GIFTS_PATH, { aid: 'ready' })}>
                  on {count(ready.gifts, 'gift')}, {pounds(ready.donationsMinor)}
                </Link>
              ),
          },
          ...(ready.adjustmentMinor > 0
            ? [
                {
                  label: 'To give back',
                  value: pounds(ready.adjustmentMinor),
                  detail: 'On gifts taken out since they were claimed',
                },
              ]
            : []),
          {
            label: 'Claim the oldest by',
            value: ready.claimBy === null ? 'No deadline' : formatDate(ready.claimBy),
          },
          { label: 'Donors with a declaration', value: String(aid.declarations.donors) },
        ]}
      />
      <Panel title="What is holding the rest up">
        <DataTable
          caption="Gifts Gift Aid cannot be claimed on, by why"
          captionHidden
          columns={heldColumns}
          rows={aid.held}
          rowKey={(row) => row.standing}
          empty={<Nothing>Nothing is held up.</Nothing>}
        />
      </Panel>
      <Panel title="Claims">
        {claimed.length > 0 && (
          <p className="text-body text-muted">
            {pounds(claimed.reduce((sum, claim) => sum + claim.taxMinor, 0))} claimed so far.
          </p>
        )}
        <DataTable
          caption="Claims, latest first"
          captionHidden
          columns={claimColumns}
          rows={claims}
          rowKey={(claim) => claim.id}
          empty={<Nothing>No claims yet.</Nothing>}
        />
      </Panel>
      {starting && (
        <StartDialog
          onClose={() => {
            setStarting(false);
          }}
        />
      )}
    </>
  );
}

/** What can be claimed, what cannot and why, and every claim made. */
export default function GiftAidPage() {
  const { state, retry } = useLoad(loadGiftAid);
  return (
    <FundraisingScreen title={TITLE}>
      <WhenLoaded state={state} label="Loading Gift Aid" retry={retry}>
        {(aid) => <GiftAidOverview aid={aid} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
