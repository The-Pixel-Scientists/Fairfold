// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  minorOf,
  Nothing,
  Notice,
  orNull,
  PageHeader,
  Pager,
  Panel,
  RadioGroup,
  RecordHistory,
  refuse,
  saveText,
  Stats,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useNavigate,
  usePagedList,
  useRecordTitle,
  useStepUp,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column, StepUp } from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  claimStatusLabels,
  fundraisingMessages,
  GIFT_AID_CURRENCY,
  SCHEDULE_LINES,
  taxOn,
} from '../contracts/index.ts';
import type { Claim, ClaimLine, ClaimSmallYear, ScheduleLayout } from '../contracts/index.ts';
import { scheduleFiles, type ScheduleFile } from './claims/schedule-csv.ts';
import {
  deleteClaim,
  loadClaim,
  loadClaimHistory,
  loadSchedule,
  removeClaimLine,
  sendClaim,
  settleClaim,
  stepClaimBack,
} from './loaders.ts';
import { FundraisingScreen, useParam } from './parts.tsx';
import {
  FUNDRAISING_PATH,
  GIFT_AID_PATH,
  giftPath,
  SMALL_DONATIONS_PATH,
  supporterPath,
} from './paths.ts';
import { claimTones, count, formatDate, money, taxYearName } from './words.ts';

const HMRC_SCHEDULE =
  'https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations';

const pounds = (amountMinor: number) => money(amountMinor, GIFT_AID_CURRENCY);

interface DialogProps {
  claim: Claim;
  step: StepUp;
  onClose: () => void;
  onDone: (said: string) => void;
}

function SentDialog({ claim, step, onClose, onDone }: DialogProps) {
  const today = useTenantToday();
  const [sentOn, setSentOn] = useState<string | null>(today);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const form = useSubmit(['sentOn', 'hmrcReference', 'note'], async () => {
    const sent = await step.run(() =>
      sendClaim(claim.id, { sentOn: sentOn ?? '', hmrcReference: orNull(reference), note }),
    );
    if (sent !== null) onDone('Claim recorded as sent.');
  });
  return (
    <FormDialog
      title="Record this claim as sent"
      description="Do this once you have sent it to HMRC yourself. What is on it is fixed from then, and the declarations behind it are kept for six years."
      submit="Record as sent"
      form={form}
      onClose={onClose}
      paused={step.asking}
    >
      <DateField form={form} id="sentOn" label="Sent on" value={sentOn} onChange={setSentOn} />
      <TextField
        form={form}
        id="hmrcReference"
        label="HMRC’s reference"
        optional
        hint="From the page HMRC shows once a claim is in."
        className="max-w-64"
        value={reference}
        onChange={setReference}
      />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function SettledDialog({ claim, step, onClose, onDone }: DialogProps) {
  const today = useTenantToday();
  const [settledOn, setSettledOn] = useState<string | null>(today);
  const [received, setReceived] = useState<unknown>(amountOf(claim.taxMinor, GIFT_AID_CURRENCY));
  const [note, setNote] = useState(claim.note);
  const form = useSubmit(['settledOn', 'receivedMinor', 'note'], async () => {
    const receivedMinor =
      minorOf(received) ?? refuse('receivedMinor', fundraisingMessages.received);
    const settled = await step.run(() =>
      settleClaim(claim.id, { settledOn: settledOn ?? '', receivedMinor, note }),
    );
    if (settled !== null) onDone('Payment from HMRC recorded.');
  });
  return (
    <FormDialog
      title="Record what HMRC paid"
      submit="Record payment"
      form={form}
      onClose={onClose}
      paused={step.asking}
    >
      <DateField
        form={form}
        id="settledOn"
        label="Came in on"
        value={settledOn}
        onChange={setSettledOn}
      />
      <AmountField
        form={form}
        id="receivedMinor"
        label="Amount"
        hint={`You claimed ${pounds(claim.taxMinor)}.`}
        value={received}
        onChange={setReceived}
        currency={GIFT_AID_CURRENCY}
      />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        hint="Such as why HMRC paid a different amount."
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

const save = ({ name, text }: ScheduleFile) => {
  saveText(name, text, 'text/csv;charset=utf-8');
};

/**
 * A big claim's files, each with its own button: a browser drops all but the
 * first few of several downloads at once, and says nothing.
 */
function Parts({ files }: { files: readonly ScheduleFile[] }) {
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  return (
    <ol aria-label="Files to download" className="flex max-w-prose flex-col gap-2">
      {files.map((file, at) => (
        <li key={file.name} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button
            onClick={() => {
              save(file);
              setSaved((now) => new Set(now).add(file.name));
            }}
          >
            Download part {at + 1}
          </Button>
          <span className="text-body text-ink">
            {count(file.lines, 'line')}, {pounds(file.totalMinor)}
          </span>
          {saved.has(file.name) && <Tag tone="success">Downloaded</Tag>}
        </li>
      ))}
    </ol>
  );
}

/** The files to fill in HMRC's schedule from, and how to send it. */
function Schedule({ claim, step }: { claim: Claim; step: StepUp }) {
  // A claim for small donations alone has no schedule: HMRC asks only for a total.
  const hasGifts = claim.firstGiftOn !== null;
  const smallBack = claim.small.reduce((sum, year) => sum + year.givenBackMinor, 0);
  return (
    <Panel title="Send it to HMRC">
      <ol className="flex max-w-prose list-decimal flex-col gap-2 pl-5 text-body text-ink">
        {hasGifts && (
          <>
            <li>Download the gifts below. The file has the same columns as HMRC’s schedule.</li>
            <li>
              Get <a href={HMRC_SCHEDULE}>HMRC’s own schedule spreadsheet</a> and copy the values
              into it. HMRC takes only its own file, so paste values without their formatting and
              check the totals match.
            </li>
          </>
        )}
        {claim.firstGiftOn !== null && (
          <li>Give the earliest gift as {formatDate(claim.firstGiftOn)} where HMRC asks.</li>
        )}
        {claim.adjustmentMinor > 0 && (
          <li>
            Enter {pounds(claim.adjustmentMinor)} as tax claimed too much before. That is the tax,
            not the gifts.
          </li>
        )}
        {claim.overseas > 0 && (
          <li>
            Mark the donors of {count(claim.overseas, 'gift')} as not resident in the United
            Kingdom. They have no postcode in the file, and HMRC wants their full address.
          </li>
        )}
        {claim.small
          .filter((year) => year.donationsMinor > 0)
          .map((year) => (
            <li key={year.taxYear}>
              Enter {pounds(year.donationsMinor)} of small donations for the tax year{' '}
              {taxYearName(year.taxYear)}. Say that you are not claiming for community buildings.
            </li>
          ))}
        {smallBack > 0 && (
          <li>
            Enter {pounds(taxOn(smallBack, claim.ratePercent))} as claimed too much before on small
            donations.
          </li>
        )}
        <li>Claim through your charity’s HMRC account, then record it here as sent.</li>
      </ol>
      {hasGifts && <Download claim={claim} step={step} />}
    </Panel>
  );
}

/** The gifts on a claim, laid out as HMRC's schedule has them. */
function Download({ claim, step }: { claim: Claim; step: StepUp }) {
  const [layout, setLayout] = useState<ScheduleLayout>('gift');
  const [parts, setParts] = useState<readonly ScheduleFile[]>([]);
  const action = useAction(step);
  return (
    <>
      <RadioGroup
        legend="Lines in the file"
        name="layout"
        value={layout}
        onValueChange={(value) => {
          setLayout(value as ScheduleLayout);
          setParts([]);
          action.say('');
        }}
        options={[
          { value: 'gift', label: 'One for each gift' },
          {
            value: 'donor',
            label: 'One for each donor in a financial year',
            hint: 'HMRC allows this for regular gifts, dated by the latest.',
          },
        ]}
      />
      {action.said}
      <div>
        <Button
          onClick={() =>
            void action.run(
              () => loadSchedule(claim.id, layout),
              (schedule) => {
                const files = scheduleFiles(schedule, layout);
                const [only] = files;
                if (files.length === 1 && only !== undefined) {
                  save(only);
                  return `${count(only.lines, 'line')} downloaded.`;
                }
                setParts(files);
                return `HMRC takes ${count(SCHEDULE_LINES, 'line')} at a time, so this claim is in ${count(files.length, 'file')}. Download each one.`;
              },
            )
          }
        >
          Download the gifts
        </Button>
      </div>
      {parts.length > 0 && <Parts key={layout} files={parts} />}
      <p className="text-body text-muted">
        The file holds names and addresses. Delete it from your computer once the claim is in.
      </p>
    </>
  );
}

const smallColumns: readonly Column<ClaimSmallYear>[] = [
  { key: 'year', header: 'Tax year', rowHeader: true, cell: (row) => taxYearName(row.taxYear) },
  { key: 'gifts', header: 'Donations', align: 'end', cell: (row) => String(row.gifts) },
  { key: 'given', header: 'Given', align: 'end', cell: (row) => pounds(row.donationsMinor) },
  {
    key: 'back',
    header: 'Paid back since',
    align: 'end',
    cell: (row) => pounds(row.givenBackMinor),
  },
];

/** The small donations on the claim, which HMRC asks for as a total for each tax year. */
function Small({ claim, canChoose }: { claim: Claim; canChoose: boolean }) {
  if (claim.small.length === 0 && !canChoose) return null;
  return (
    <Panel
      title="Small cash donations"
      actions={canChoose && <LinkButton to={SMALL_DONATIONS_PATH}>Choose the tax years</LinkButton>}
    >
      {claim.small.length === 0 ? (
        <Nothing>None are on this claim.</Nothing>
      ) : (
        <DataTable
          caption="Small donations on this claim, by tax year"
          captionHidden
          columns={smallColumns}
          rows={claim.small}
          rowKey={(row) => String(row.taxYear)}
        />
      )}
    </Panel>
  );
}

function ClaimRecord({ claim, onChanged }: { claim: Claim; onChanged: () => void }) {
  const list = usePagedList();
  const navigate = useNavigate();
  const step = useStepUp();
  const action = useAction(step);
  const [open, setOpen] = useState<'sent' | 'settled' | null>(null);
  const canClaim = useCan('fundraising.claims.manage');
  const title = `Claim ${String(claim.number)}`;
  useRecordTitle(title);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadClaimHistory(claim.id, query),
    [claim.id],
  );
  const { status } = claim;
  const draft = status === 'draft';
  const done = (said: string) => {
    setOpen(null);
    action.say(said);
    onChanged();
  };
  const columns: readonly Column<ClaimLine>[] = [
    {
      key: 'donor',
      header: 'Donor',
      rowHeader: true,
      cell: (line) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {line.donor === null ? (
            <span className="text-muted">Name removed when its time was up</span>
          ) : (
            <Link to={supporterPath(line.donorId)}>{line.donor}</Link>
          )}
          {line.overseas && <span className="block text-sm text-muted">Lives abroad</span>}
        </span>
      ),
    },
    {
      key: 'on',
      header: 'Gift',
      // The date alone, many times over, tells a list of links nothing: say whose gift it is.
      cell: (line) => (
        <Link to={giftPath(line.giftId)}>
          <span className="sr-only">Gift of </span>
          {formatDate(line.givenOn)}
          <span className="sr-only">
            {` from ${line.donor ?? 'a donor whose name was removed'}`}
          </span>
        </Link>
      ),
    },
    { key: 'amount', header: 'Given', align: 'end', cell: (line) => pounds(line.donationMinor) },
    {
      key: 'kind',
      header: 'On the claim as',
      cell: (line) =>
        line.givesBack ? <Tag tone="warning">Tax to give back</Tag> : 'A gift to claim on',
    },
    ...(draft && canClaim
      ? [
          {
            key: 'remove',
            header: 'Take off',
            cell: (line: ClaimLine) =>
              !line.givesBack && (
                <ConfirmButton
                  label="Take off"
                  about={`${line.donor ?? 'this donor'}, ${formatDate(line.givenOn)}`}
                  title="Take this gift off the claim?"
                  detail="It stays ready, so your next claim picks it up unless something about it changes."
                  submit="Take off"
                  tone="primary"
                  action={() => removeClaimLine(claim.id, line.id)}
                  stepUp={step}
                  onDone={() => {
                    done('Gift taken off the claim.');
                  }}
                />
              ),
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title={title}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            Gift Aid
            <Tag tone={claimTones[status]}>{claimStatusLabels[status]}</Tag>
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gift Aid', to: GIFT_AID_PATH },
          { label: title },
        ]}
        actions={
          canClaim && (
            <>
              {draft ? (
                <ConfirmButton
                  label="Delete claim"
                  title="Delete this claim?"
                  detail="Its gifts go back to being ready to claim. Nothing was sent to HMRC."
                  submit="Delete claim"
                  action={async () => {
                    await deleteClaim(claim.id);
                    return true;
                  }}
                  stepUp={step}
                  onDone={() => {
                    navigate(GIFT_AID_PATH);
                  }}
                />
              ) : (
                <ConfirmButton
                  label={status === 'sent' ? 'It was not sent' : 'Undo the payment'}
                  title={status === 'sent' ? 'Take this claim back?' : 'Undo this payment?'}
                  detail={
                    status === 'sent'
                      ? 'It goes back to being made up, so you can change what is on it. Do this only if HMRC does not have it.'
                      : 'The claim goes back to waiting for HMRC to pay.'
                  }
                  submit={status === 'sent' ? 'Take it back' : 'Undo payment'}
                  tone="primary"
                  variant="secondary"
                  action={() => stepClaimBack(claim.id)}
                  stepUp={step}
                  onDone={() => {
                    done('Claim stepped back.');
                  }}
                />
              )}
              {status !== 'settled' && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setOpen(draft ? 'sent' : 'settled');
                  }}
                >
                  {draft ? 'Record as sent' : 'Record what HMRC paid'}
                </Button>
              )}
            </>
          )
        }
      />
      {action.said}
      {claim.receivedMinor !== null && claim.receivedMinor !== claim.taxMinor && (
        <Notice tone="warning" title="HMRC paid a different amount">
          You claimed {pounds(claim.taxMinor)} and {pounds(claim.receivedMinor)} came in.
        </Notice>
      )}
      <Stats
        label="What this claim comes to"
        items={[
          {
            label: 'Tax to claim',
            value: pounds(claim.taxMinor),
            detail:
              claim.adjustmentMinor > 0
                ? `After giving back ${pounds(claim.adjustmentMinor)}`
                : `At ${String(claim.ratePercent)}% basic rate`,
          },
          {
            label: 'Gifts',
            value: pounds(claim.donationsMinor),
            detail: `${count(claim.gifts, 'gift')} from ${count(claim.donors, 'donor')}`,
          },
          ...(claim.small.length === 0
            ? []
            : [
                {
                  label: 'Small cash donations',
                  value: pounds(claim.smallMinor),
                  detail: 'With no declaration needed',
                },
              ]),
          { label: 'Up to', value: formatDate(claim.toOn) },
          ...(claim.sentOn === null ? [] : [{ label: 'Sent', value: formatDate(claim.sentOn) }]),
          ...(claim.receivedMinor === null
            ? []
            : [
                {
                  label: 'HMRC paid',
                  value: pounds(claim.receivedMinor),
                  detail: claim.settledOn === null ? undefined : formatDate(claim.settledOn),
                },
              ]),
        ]}
      />
      {canClaim && status !== 'settled' && <Schedule claim={claim} step={step} />}
      <Small claim={claim} canChoose={draft && canClaim} />
      <Panel title="Gifts on this claim">
        <DataTable
          caption="Gifts on this claim, earliest first"
          captionHidden
          columns={columns}
          rows={claim.lines}
          rowKey={(line) => line.id}
          empty={<Nothing>Nothing is on this claim.</Nothing>}
        />
        <Pager
          list={list}
          page={claim.page}
          pageSize={claim.pageSize}
          total={claim.linesTotal}
          label="Pages of gifts on this claim"
        />
      </Panel>
      <Panel title="About this claim">
        <SummaryList
          items={[
            { term: 'Charity', value: claim.charityName },
            { term: 'HMRC’s reference', value: claim.hmrcReference ?? 'None recorded' },
            ...(claim.note === ''
              ? []
              : [{ term: 'Note', value: <LongText label="the note">{claim.note}</LongText> }]),
          ]}
        />
      </Panel>
      <RecordHistory load={loadHistory} what="this claim" currency={GIFT_AID_CURRENCY} />
      {open === 'sent' && (
        <SentDialog
          claim={claim}
          step={step}
          onClose={() => {
            setOpen(null);
          }}
          onDone={done}
        />
      )}
      {open === 'settled' && (
        <SettledDialog
          claim={claim}
          step={step}
          onClose={() => {
            setOpen(null);
          }}
          onDone={done}
        />
      )}
      {step.dialog}
    </>
  );
}

/** One claim: what is on it, the file for HMRC, and what came of it. */
export default function ClaimPage() {
  const claimId = useParam('claimId');
  const { key } = usePagedList();
  const [version, setVersion] = useState(0);
  const { state, retry } = useLoad(
    loadClaim,
    `${claimId}?${key.replace(/^\?/, '')}#${String(version)}`,
  );
  return (
    <FundraisingScreen title="Gift Aid claim">
      <WhenLoaded state={state} label="Loading this claim" retry={retry}>
        {(claim) => (
          <ClaimRecord
            key={claim.id}
            claim={claim}
            onChanged={() => {
              setVersion((now) => now + 1);
            }}
          />
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
