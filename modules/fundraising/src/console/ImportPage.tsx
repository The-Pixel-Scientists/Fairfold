// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  currencyOf,
  momentWords,
  minorDigitsOf,
  readCsvRows,
} from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';
import {
  Button,
  ChoiceField,
  DataTable,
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
import { columnId, FileColumns, fileWords } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  fundraisingMessages,
  guessColumns,
  importFieldLabels,
  importFields,
  MAX_IMPORT_ROWS,
} from '../contracts/index.ts';
import type { GiftImport, GiftImported, ImportField } from '../contracts/index.ts';
import { Checked } from './import/Checked.tsx';
import type { CheckedFile } from './import/Checked.tsx';
import { readRows } from './import/rows.ts';
import type { Columns } from './import/rows.ts';
import { checkImport, loadImport } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly } from './parts.tsx';
import { FUNDRAISING_PATH, GIFTS_PATH, THANKS_PATH } from './paths.ts';
import { count } from './words.ts';

const TITLE = 'Import gifts';
const MAX_BYTES = 5 * 1024 * 1024;
const REQUIRED: readonly ImportField[] = ['receivedOn', 'amount'];

interface Chosen {
  readonly name: string;
  readonly rows: readonly CsvRow[];
}

type Loaded = Awaited<ReturnType<typeof loadImport>>;

function ChooseFile({
  loaded: { settings, choices },
  hidden,
  onChecked,
}: {
  loaded: Loaded;
  /** Kept on the page while its rows are checked, so going back finds it as it was. */
  hidden: boolean;
  onChecked: (file: CheckedFile) => void;
}) {
  const [file, setFile] = useState<Chosen | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [columns, setColumns] = useState<Columns>({});
  const [currency, setCurrency] = useState<string>(choices.base);
  const [methodKey, setMethodKey] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [fundId, setFundId] = useState('');

  const form = useSubmit(
    ['file', ...importFields.map(columnId), 'currency', 'methodKey', 'campaignId', 'fundId'],
    async () => {
      if (file === null) {
        return refuse(
          'file',
          tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the file to import.',
        );
      }
      // Nothing in it: saying which column is which would be no help.
      if (file.rows.length === 0) return refuse('file', 'This file is empty. Choose another.');
      for (const field of REQUIRED) {
        if (columns[field] === undefined) {
          refuse(columnId(field), 'Choose the column it is in.');
        }
      }
      if (methodKey === '') refuse('methodKey', fundraisingMessages.method);
      const { read, unread } = readRows(file.rows, columns, {
        headings,
        currency,
        digits: minorDigitsOf(currencyOf(currency)),
        today: choices.today,
      });
      if (read.length === 0) {
        refuse(
          'file',
          unread[0] === undefined
            ? 'This file has no gifts in it.'
            : `No row could be read. On line ${String(unread[0].line)}: ${unread[0].why}`,
        );
      }
      if (read.length > MAX_IMPORT_ROWS) {
        refuse(
          'file',
          `This file has ${count(read.length, 'gift')}. Split it into files of ${count(MAX_IMPORT_ROWS, 'gift')} or fewer.`,
        );
      }
      const shared = {
        currency: currency as GiftImport['currency'],
        methodKey,
        campaignId: chosen(campaignId),
        fundId: chosen(fundId),
      };
      const found = await checkImport({
        ...shared,
        rows: read.map(({ receivedOn, amountMinor, reference, note, name, email }) => ({
          receivedOn,
          amountMinor,
          reference,
          note,
          name,
          email,
        })),
      });
      onChecked({ shared: { ...shared, fileName: file.name }, read, unread, found });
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
    const rows = readCsvRows(await fileWords(picked));
    setFile({ name: picked.name.slice(-200), rows });
    setColumns(guessColumns(rows[0]?.cells ?? []));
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
          <FormField
            id="file"
            label="CSV file"
            hint={`From your bank, a giving website or a spreadsheet saved as CSV, up to 5 MB and ${count(MAX_IMPORT_ROWS, 'gift')}. It is read on your computer and is not kept.`}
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
              fields={importFields}
              labels={importFieldLabels}
              required={REQUIRED}
              columns={columns}
              onColumns={setColumns}
              headings={headings}
              onHeadings={setHeadings}
            />
          )}
        </div>
      </Panel>
      <Panel title="The same for every gift in it">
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
            options={wordChoices(settings.words.methods)}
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
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Check the file
        </Button>
        <Link to={GIFTS_PATH}>Cancel</Link>
      </div>
    </form>
  );
}

const importedAt = (at: string): string => {
  const { day, time } = momentWords(new Date(at));
  return `${day}, ${time}`;
};

function Imports({ imports }: { imports: readonly GiftImported[] }) {
  if (imports.length === 0) return null;
  return (
    <Panel title="Files imported before">
      <DataTable
        caption="Files imported before, latest first"
        captionHidden
        columns={[
          {
            key: 'file',
            header: 'File',
            rowHeader: true,
            cell: (row) => <span className="break-all whitespace-normal">{row.fileName}</span>,
          },
          { key: 'gifts', header: 'Gifts', align: 'end', cell: (row) => String(row.gifts) },
          { key: 'at', header: 'Imported', cell: (row) => importedAt(row.at) },
        ]}
        rows={imports}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}

function Import({ loaded }: { loaded: Loaded }) {
  const [file, setFile] = useState<CheckedFile | null>(null);
  const [done, setDone] = useState<GiftImported[]>([]);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && done[0] !== undefined && (
          <Notice
            tone="success"
            title={`${count(done[0].gifts, 'gift')} recorded from ${done[0].fileName}`}
          >
            <Link to={GIFTS_PATH}>See the gifts</Link>, or{' '}
            <Link to={THANKS_PATH}>thank the donors</Link>.
          </Notice>
        )}
      </div>
      <ChooseFile
        key={done.length}
        loaded={loaded}
        hidden={file !== null}
        onChecked={(checked) => {
          setFile(checked);
          window.scrollTo(0, 0);
        }}
      />
      {file === null ? (
        <Imports imports={[...done, ...loaded.imports]} />
      ) : (
        <Checked
          file={file}
          mayAdd={loaded.choices.mayAddPeople}
          onBack={() => {
            setFile(null);
          }}
          onDone={(imported) => {
            setFile(null);
            setDone((now) => [imported, ...now]);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

/** Records many gifts from a file, once a person has been through what it found. */
export default function ImportPage() {
  const { state, retry } = useLoad(loadImport, '');
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Bring in gifts from your bank or a giving website. You see who each one is from before anything is recorded."
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gifts', to: GIFTS_PATH },
          { label: TITLE },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <Import loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="gifts" />
      )}
    </FundraisingScreen>
  );
}
