// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  currencyOf,
  isCurrency,
  minorDigitsOf,
  readCsvRows,
} from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  ChoiceField,
  DataTable,
  DateField,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  Panel,
  refuse,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { columnId, FileColumns, UnreadRows, useRequestKey } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  filePlatforms,
  fundraisingMessages,
  guessPaymentColumns,
  isGiftAidReport,
  MAX_IMPORT_ROWS,
  paymentFileFieldLabels,
  paymentFileFields,
  paymentPlatformLabels,
} from '../contracts/index.ts';
import type {
  FilePlatform,
  PaymentFile,
  PaymentFileField,
  PaymentFileTaken,
} from '../contracts/index.ts';
import type { UnreadRow } from './import/rows.ts';
import { loadPaymentFiles, takePaymentFile } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly } from './parts.tsx';
import { FUNDRAISING_PATH, IMPORT_PATH, NEW_SERVICE_PATH, PAYMENTS_PATH } from './paths.ts';
import { payoutsIn, reached, readPaymentRows, rowsToTake } from './payments/file-rows.ts';
import { ReceiptsBox } from './payments/ReceiptsBox.tsx';
import type { FileColumnsOf } from './payments/file-rows.ts';
import { when } from './payments/when.ts';
import { count, formatDate, money } from './words.ts';

const TITLE = 'Take in a giving site’s file';
const MAX_BYTES = 5 * 1024 * 1024;
const REQUIRED: readonly PaymentFileField[] = ['reference', 'takenOn', 'amount'];

const where: Readonly<Record<FilePlatform, string>> = {
  justgiving:
    'In JustGiving, open Reports and download a payment report as CSV, with JustGiving’s own columns and days as DD/MM/YYYY. It says which payout each donation was in. Gift Aid is paid by itself, so take in that report too.',
  enthuse:
    'In Enthuse, download the payments report as CSV, with Enthuse’s own columns. It says which payout each donation was in.',
  paypal:
    'In PayPal, open Activity, then Download, and choose Balance affecting as CSV. If you connect PayPal instead, this happens by itself.',
};

interface Chosen {
  readonly name: string;
  readonly rows: readonly CsvRow[];
}

interface Ready {
  readonly body: PaymentFile;
  readonly unread: readonly UnreadRow[];
  readonly passed: number;
  readonly monthFirst: boolean;
  readonly today: string;
}

type Loaded = Awaited<ReturnType<typeof loadPaymentFiles>>;

function ChooseFile({
  loaded: { settings, choices },
  hidden,
  onReady,
}: {
  loaded: Loaded;
  /** Kept on the page while its rows are looked at, so going back finds it as it was. */
  hidden: boolean;
  onReady: (file: Ready) => void;
}) {
  const [platform, setPlatform] = useState<FilePlatform>('justgiving');
  const [file, setFile] = useState<Chosen | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [columns, setColumns] = useState<FileColumnsOf>({});
  const [currency, setCurrency] = useState<string>(choices.base);
  const methods = wordChoices(settings.words.methods);
  const [methodKey, setMethodKey] = useState(
    methods.some(({ value }) => value === 'platform') ? 'platform' : '',
  );
  const [campaignId, setCampaignId] = useState('');
  const [fundId, setFundId] = useState('');
  // JustGiving claims for every charity. PayPal never does.
  const [claims, setClaims] = useState(true);
  const claimsGiftAid = platform !== 'paypal' && claims;
  const [receipts, setReceipts] = useState(false);
  const [aidReport, setAidReport] = useState(false);
  const giftAidReport = platform === 'justgiving' && aidReport;

  /** Reads the headings again, because each site has its own words for them. */
  function guess(site: FilePlatform, first: readonly string[]) {
    const guessed = guessPaymentColumns(first, site);
    setColumns(guessed);
    setAidReport(isGiftAidReport(site, first));
    return guessed;
  }

  const form = useSubmit(
    [
      'platform',
      'file',
      ...paymentFileFields.map(columnId),
      'currency',
      'methodKey',
      'campaignId',
      'fundId',
    ],
    () => {
      if (file === null) {
        return refuse(
          'file',
          tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the file to take in.',
        );
      }
      for (const field of REQUIRED) {
        if (columns[field] === undefined) refuse(columnId(field), 'Choose the column it is in.');
      }
      if (methodKey === '') refuse('methodKey', fundraisingMessages.method);
      const named =
        columns.currency === undefined
          ? ''
          : (file.rows[1]?.cells[columns.currency] ?? '').trim().toUpperCase();
      const unused = [currency, named].find(
        (each) => isCurrency(each) && !choices.currencies.some((used) => used === each),
      );
      if (unused !== undefined) {
        refuse(
          'file',
          `This file is in ${unused}, which your organisation does not use. Somebody who looks after your organisation’s settings can add it.`,
        );
      }
      const { rows, unread, passed, monthFirst } = readPaymentRows(file.rows, columns, {
        platform,
        claimsGiftAid,
        giftAidReport,
        headings,
        currency,
        digits: minorDigitsOf(currencyOf(currency)),
        today: choices.today,
      });
      if (rows.length === 0) {
        refuse(
          'file',
          unread[0] === undefined
            ? 'This file has no payments in it.'
            : `No row could be read. On line ${String(unread[0].line)}: ${unread[0].why}`,
        );
      }
      if (rows.length > MAX_IMPORT_ROWS) {
        refuse(
          'file',
          `This file has ${count(rows.length, 'row')}. Choose a shorter time on the site, so that each file has ${count(MAX_IMPORT_ROWS, 'row')} or fewer.`,
        );
      }
      onReady({
        body: {
          fileName: file.name,
          platform,
          currency: currencyOf(currency),
          methodKey,
          campaignId: chosen(campaignId),
          fundId: chosen(fundId),
          claimsGiftAid,
          receipts,
          rows: [...rows],
        },
        unread,
        passed,
        monthFirst,
        today: choices.today,
      });
      return Promise.resolve();
    },
  );

  async function choose(picked: File | undefined) {
    const big = picked !== undefined && picked.size > MAX_BYTES;
    setTooBig(big);
    if (picked === undefined || big) {
      setFile(null);
      setColumns({});
      return;
    }
    const rows = readCsvRows(await picked.text());
    setFile({ name: picked.name.slice(-200), rows });
    const guessed = guess(platform, rows[0]?.cells ?? []);
    const named =
      guessed.currency === undefined ? '' : (rows[1]?.cells[guessed.currency] ?? '').trim();
    if (isCurrency(named) && choices.currencies.some((used) => used === named)) {
      setCurrency(named);
    }
  }

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      hidden={hidden}
      className={hidden ? undefined : 'flex max-w-3xl flex-col gap-stack'}
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The file">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="platform"
            label="Where it is from"
            hint={where[platform]}
            value={platform}
            onChange={(value) => {
              const site = value as FilePlatform;
              setPlatform(site);
              if (file !== null) guess(site, file.rows[0]?.cells ?? []);
            }}
            options={filePlatforms.map((each) => ({
              value: each,
              label: paymentPlatformLabels[each],
            }))}
          />
          <FormField
            id="file"
            label="CSV file"
            hint={`Up to 5 MB and ${count(MAX_IMPORT_ROWS, 'row')}. It is read on your computer and is not kept.`}
            error={form.errorFor('file')}
          >
            <Input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                void choose(event.target.files?.[0]);
              }}
            />
          </FormField>
          {file !== null && (
            <FileColumns
              form={form}
              rows={file.rows.map(({ cells }) => cells)}
              fields={paymentFileFields}
              labels={paymentFileFieldLabels}
              required={REQUIRED}
              columns={columns}
              onColumns={setColumns}
              headings={headings}
              onHeadings={setHeadings}
            />
          )}
          {file !== null && platform === 'justgiving' && (
            <div className="flex flex-col gap-2">
              <Checkbox
                id="giftAidReport"
                label="This is JustGiving’s report of the Gift Aid it paid"
                checked={aidReport}
                onCheckedChange={setAidReport}
              />
              <p className="max-w-prose text-sm text-muted">
                Each row is then Gift Aid, and not the donation again. Take in the donations from
                the payment report.
              </p>
            </div>
          )}
        </div>
      </Panel>
      <Panel title="The gifts it makes">
        <div className="flex flex-col gap-5">
          <CurrencyField
            form={form}
            choices={choices}
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              setCampaignId('');
            }}
          />
          <ChoiceField
            form={form}
            id="methodKey"
            label="How they were paid"
            value={methodKey}
            onChange={setMethodKey}
            options={methods}
            none="Choose how"
          />
          <CampaignField
            form={form}
            choices={choices}
            current={null}
            currency={currency}
            value={campaignId}
            onChange={(value) => {
              setCampaignId(value);
              const campaign = choices.campaigns.find(({ id }) => id === value);
              if (fundId === '') setFundId(campaign?.fundId ?? '');
            }}
          />
          <FundField
            form={form}
            choices={choices}
            current={null}
            value={fundId}
            onChange={setFundId}
          />
          {platform !== 'paypal' && (
            <div className="flex flex-col gap-2">
              <Checkbox
                id="claimsGiftAid"
                label={`${paymentPlatformLabels[platform]} claims the Gift Aid`}
                checked={claims}
                onCheckedChange={setClaims}
              />
              <p className="max-w-prose text-sm text-muted">
                Leave this ticked unless you claim it yourselves. Fairfold then keeps these gifts
                off your own claims, because HMRC pays only once.
              </p>
            </div>
          )}
          <ReceiptsBox checked={receipts} onChange={setReceipts} />
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Read the file
        </Button>
        <Link to={PAYMENTS_PATH}>Cancel</Link>
      </div>
    </form>
  );
}

function LookOver({
  file: { body, unread, passed, monthFirst, today },
  onBack,
  onDone,
}: {
  file: Ready;
  onBack: () => void;
  onDone: (taken: PaymentFileTaken) => void;
}) {
  const requestKey = useRequestKey();
  const [arrivedOn, setArrivedOn] = useState<string | null>(null);
  const loose = body.rows.filter(({ payout }) => payout === null);
  const taken = rowsToTake(body.rows, arrivedOn === '' ? null : arrivedOn);
  const form = useSubmit(['rows', 'arrivedOn'], async () => {
    if (arrivedOn && (!/^\d{4}-\d{2}-\d{2}$/.test(arrivedOn) || arrivedOn > today)) {
      refuse('arrivedOn', fundraisingMessages.paidInOn);
    }
    if (taken.length === 0) refuse('arrivedOn', 'Say which day this money reached your bank.');
    const sent = { ...body, rows: taken };
    onDone(await takePaymentFile(sent, requestKey(sent)));
  });
  const of = (kind: PaymentFile['rows'][number]['kind']) =>
    body.rows.filter((row) => row.kind === kind);
  const inAll = (rows: PaymentFile['rows']) =>
    rows.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  const payments = of('payment');
  const refunds = [...of('refund'), ...of('dispute')];
  const returned = of('dispute_won');
  const others = [...of('other_in'), ...of('other_out')];
  const giftAid =
    inAll(of('gift_aid')) -
    inAll(of('gift_aid_back')) +
    body.rows.reduce((sum, { giftAidMinor }) => sum + giftAidMinor, 0);
  const fees = body.rows.reduce((sum, { feeMinor }) => sum + feeMinor, 0);
  const payouts = payoutsIn(body.rows);
  const amount = (minor: number) => money(minor, body.currency);
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Notice
        tone="info"
        title={`${count(payments.length, 'payment')}, ${amount(inAll(payments))} before fees`}
      >
        {[
          refunds.length > 0
            ? `${count(refunds.length, 'refund')} of ${amount(inAll(refunds))} in all.`
            : '',
          returned.length > 0 ? `${amount(inAll(returned))} that came back to you.` : '',
          others.length > 0
            ? `${count(others.length, 'row')} of other money, such as tickets, which ${others.length === 1 ? 'is' : 'are'} no gift and only ${others.length === 1 ? 'counts' : 'count'} towards the payout.`
            : '',
          giftAid === 0
            ? ''
            : giftAid > 0
              ? `${amount(giftAid)} of Gift Aid the site claimed.`
              : `${amount(-giftAid)} of Gift Aid the site took back.`,
          fees !== 0 ? `${amount(fees)} in fees.` : '',
          passed > 0
            ? `${count(passed, 'row')} left out: not a donation, or it never went through.`
            : '',
          'Payments that are here already are left as they are. Nothing becomes a gift until you say whose it is.',
        ]
          .filter(Boolean)
          .join(' ')}
      </Notice>
      {monthFirst && (
        <Notice tone="danger" title="Some days are written month first">
          Fairfold reads days as DD/MM/YYYY, so 03/04/2026 is 3 April. The other days in this file
          may be wrong. Download it again with days as DD/MM/YYYY.
        </Notice>
      )}
      <UnreadRows rows={unread} byHand="record them by hand" />
      {loose.length > 0 && (
        <Panel
          title={
            payouts.length === 0
              ? 'No payouts in this file'
              : `${count(loose.length, 'row')} with no payout yet`
          }
        >
          <div className="flex max-w-prose flex-col gap-5">
            <p className="text-body text-muted">
              These come to {amount(reached(loose))}. If that is one line on your bank statement,
              say which day it arrived. If it has not arrived, or came in several sums, leave the
              day empty. A later file can say which payout each was in, or you can pay the gifts in
              together by hand.
              {loose.some((row) => row.kind === 'gift_aid' || row.giftAidMinor > 0) &&
                ' Gift Aid has to come in with a payout or a day here, because it cannot be paid in by hand.'}
            </p>
            <DateField
              form={form}
              id="arrivedOn"
              label="Reached the bank on"
              optional
              value={arrivedOn}
              onChange={setArrivedOn}
            />
          </div>
        </Panel>
      )}
      {payouts.length > 0 && (
        <Panel title="Payouts">
          <p className="text-body text-muted">
            Hold these against your bank statement. If one is not what arrived, the file leaves
            something out, or a column is wrong.
          </p>
          <DataTable
            caption="Payouts in this file, latest first"
            captionHidden
            columns={[
              { key: 'on', header: 'Paid out', cell: (row) => formatDate(row.on) },
              {
                key: 'reference',
                header: 'Reference',
                rowHeader: true,
                cell: (row) => row.reference,
              },
              {
                key: 'payments',
                header: 'Payments',
                align: 'end',
                cell: (row) => String(row.payments),
              },
              {
                key: 'amount',
                header: 'Should have arrived',
                align: 'end',
                cell: (row) => amount(row.amountMinor),
              },
            ]}
            rows={payouts}
            rowKey={(row) => row.reference}
          />
        </Panel>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Take in {count(taken.length, 'row')}
        </Button>
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}

function Files({ files }: { files: readonly PaymentFileTaken[] }) {
  if (files.length === 0) return null;
  return (
    <Panel title="Files taken in before">
      <DataTable
        caption="Files taken in before, latest first"
        captionHidden
        columns={[
          {
            key: 'file',
            header: 'File',
            rowHeader: true,
            cell: (row) => <span className="break-all whitespace-normal">{row.fileName}</span>,
          },
          {
            key: 'platform',
            header: 'From',
            cell: (row) => paymentPlatformLabels[row.platform],
          },
          { key: 'taken', header: 'Rows taken in', align: 'end', cell: (row) => String(row.taken) },
          { key: 'at', header: 'When', cell: (row) => when(row.at) },
        ]}
        rows={files}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}

function TakeIn({ loaded }: { loaded: Loaded }) {
  const [file, setFile] = useState<Ready | null>(null);
  const [done, setDone] = useState<PaymentFileTaken[]>([]);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && done[0] !== undefined && (
          <Notice
            tone="success"
            title={`${count(done[0].taken, 'row')} taken in from ${done[0].fileName}`}
          >
            <Link to={PAYMENTS_PATH}>Say whose the payments are</Link>.
          </Notice>
        )}
      </div>
      <ChooseFile
        key={done.length}
        loaded={loaded}
        hidden={file !== null}
        onReady={(ready) => {
          setFile(ready);
          window.scrollTo(0, 0);
        }}
      />
      {file === null ? (
        <Files files={[...done, ...loaded.files]} />
      ) : (
        <LookOver
          file={file}
          onBack={() => {
            setFile(null);
          }}
          onDone={(taken) => {
            setFile(null);
            setDone((now) => [taken, ...now]);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

/** Takes in what a giving site says it took, and which payout each payment was in. */
export default function PaymentFilePage() {
  const { state, retry } = useLoad(loadPaymentFiles, '');
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description={
          <>
            For JustGiving, Enthuse, or PayPal if you have not{' '}
            <Link to={NEW_SERVICE_PATH}>connected it</Link>. For a bank’s file or a spreadsheet, use{' '}
            <Link to={IMPORT_PATH}>Import gifts</Link>.
          </>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: TITLE },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <TakeIn loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="gifts" />
      )}
    </FundraisingScreen>
  );
}
