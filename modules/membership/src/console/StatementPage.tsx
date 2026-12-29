// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finds who paid on a bank statement, so subscriptions that come in by
// transfer or standing order need not be marked as paid one at a time.

import { call } from '@pixel-scientists/domain/api';
import { isCurrency, readCsvRows, todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  refuse,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { columnId, counted, FileColumns, fileWords, LinkButton } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  checkStatement,
  guessStatementColumns,
  MAX_STATEMENT_ROWS,
  statementFields,
  statementLabels,
} from '../contracts/index.ts';
import type { MemberChoices } from '../contracts/index.ts';
import { loadChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { MEMBERSHIP_PATH, MONEY_PATH } from './paths.ts';
import { Matched } from './statement/Matched.tsx';
import type { CheckedStatement, Recorded } from './statement/Matched.tsx';
import { headingRow, readStatement } from './statement/rows.ts';
import type { Columns, StatementRows } from './statement/rows.ts';

const TITLE = 'Match a bank statement';
const MAX_BYTES = 5 * 1024 * 1024;

interface Chosen {
  readonly name: string;
  /** From the row that names the columns down. */
  readonly rows: StatementRows;
}

function ChooseFile({
  choices,
  hidden,
  onChecked,
}: {
  choices: MemberChoices;
  /** Kept on the page while its payments are checked, so going back finds it as it was. */
  hidden: boolean;
  onChecked: (file: CheckedStatement) => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const [file, setFile] = useState<Chosen | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [columns, setColumns] = useState<Columns>({});

  const form = useSubmit(['file', ...statementFields.map(columnId)], async () => {
    if (file === null) {
      return refuse('file', tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the statement.');
    }
    // Nothing in it: saying which column is which would be no help.
    if (file.rows.length === 0) return refuse('file', 'This file is empty. Choose another.');
    if (columns.paidOn === undefined) {
      refuse(columnId('paidOn'), 'Choose the column that says the day.');
    }
    if (columns.amount === undefined) {
      refuse(columnId('amount'), 'Choose the column that holds money coming in.');
    }
    if (columns.words === undefined) {
      refuse(columnId('words'), 'Choose the column that says who paid or what for.');
    }
    const { read, unread, out } = readStatement(file.rows, columns, {
      headings,
      today,
      currency: isCurrency(choices.currency) ? choices.currency : 'GBP',
    });
    if (read.length === 0) {
      refuse(
        'file',
        unread[0] === undefined
          ? 'No money came in on this statement. Check which column holds it.'
          : `No payment could be read. On line ${String(unread[0].line)}: ${unread[0].why}`,
      );
    }
    if (read.length > MAX_STATEMENT_ROWS) {
      refuse(
        'file',
        `This statement has ${counted(read.length, 'payment', 'payments')} coming in. Split it into files of ${String(MAX_STATEMENT_ROWS)} or fewer.`,
      );
    }
    const found = await call(checkStatement, {
      body: {
        rows: read.map(({ paidOn, amountMinor, words }) => ({ paidOn, amountMinor, words })),
      },
    });
    onChecked({ fileName: file.name, read, unread, out, found });
  });

  async function choose(picked: File | undefined) {
    const big = picked !== undefined && picked.size > MAX_BYTES;
    setTooBig(big);
    if (picked === undefined || big) {
      setFile(null);
      setColumns({});
      return;
    }
    const all = readCsvRows(await fileWords(picked));
    const rows = all.slice(headingRow(all));
    setFile({ name: picked.name.slice(-200), rows });
    setColumns(guessStatementColumns(rows[0]?.cells ?? []));
  }

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      hidden={hidden}
      className={hidden ? undefined : 'flex max-w-3xl flex-col gap-stack'}
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The statement">
        <div className="flex flex-col gap-5">
          <FormField
            id="file"
            label="CSV file"
            hint={`Most banks let you download one, up to 5 MB and ${counted(MAX_STATEMENT_ROWS, 'payment', 'payments')} coming in. Only money coming in leaves your computer to be matched, and only what you record is kept.`}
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
              fields={statementFields}
              labels={statementLabels}
              required={['paidOn', 'amount', 'words']}
              columns={columns}
              onColumns={setColumns}
              headings={headings}
              onHeadings={setHeadings}
            />
          )}
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Find who paid
        </Button>
        <LinkButton to={MONEY_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Statement({ choices }: { choices: MemberChoices }) {
  const [file, setFile] = useState<CheckedStatement | null>(null);
  const [done, setDone] = useState<readonly Recorded[]>([]);
  const last = done.at(-1);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && last !== undefined && (
          <Notice
            tone="success"
            title={`${counted(last.payments, 'payment', 'payments')} recorded from ${last.fileName}`}
          >
            They come to {last.total}. Each is on the member’s own record, where it can be taken
            back.
          </Notice>
        )}
      </div>
      <ChooseFile
        key={done.length}
        choices={choices}
        hidden={file !== null}
        onChecked={(checked) => {
          setFile(checked);
          window.scrollTo(0, 0);
        }}
      />
      {file !== null && (
        <Matched
          file={file}
          choices={choices}
          onBack={() => {
            setFile(null);
          }}
          onDone={(recorded) => {
            setFile(null);
            setDone([...done, recorded]);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <Statement choices={choices} />}
    </WhenLoaded>
  );
}

export default function StatementPage() {
  return (
    <Gate permission="membership.money.manage" title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Find who paid, and record what they paid towards what they owe. You check each one first."
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Money', to: MONEY_PATH },
          { label: TITLE },
        ]}
      />
      <Body />
    </Gate>
  );
}
