// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a form's responses page in Forms: what the answers come to for each
// indicator the form asks for, with a way to record it as a result. Shown
// only for a form that asks for one. The server works the figure out again as
// it records it; correcting or removing a result stays on the framework's
// page.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  FormField,
  Input,
  Link,
  Notice,
  Panel,
  RadioGroup,
  Select,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getFormFigures, listProgrammeChoices, recordFormFigure } from '../contracts/index.ts';
import type { FormFigureRule, FormFigures } from '../contracts/index.ts';
import { periodProblems, refuse } from './forms.ts';
import { FormDialog, None, RowButton } from './Page.tsx';
import { frameworkPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { formatFigure, formatPeriod } from './words.ts';

type Asked = FormFigures['indicators'][number];
type Recorded = FormFigures['results'][number];

const answers = (count: number) => `${formatNumber(count)} ${count === 1 ? 'answer' : 'answers'}`;

/** The figure an indicator's own rule makes of the answers: its total where results add up, otherwise their average. */
const usual = ({ aggregation, unit }: Asked): FormFigureRule =>
  aggregation === 'sum' && unit !== 'percentage' ? 'total' : 'average';

const figureOf = (asked: Asked, rule: FormFigureRule) => {
  const value = asked[rule];
  return value === null ? null : formatFigure(asked, value);
};

const ruleWords = { total: 'The total of', average: 'The average of' } as const;

interface Days {
  formId: string;
  from: string;
  to: string;
}

const loadBetween = (key: string) => call(getFormFigures, { query: JSON.parse(key) as Days });

const loadProgrammes = async () => (await call(listProgrammeChoices, {})).programmes;

/** Below this many answers, a figure comes close to showing what one person answered. */
const FEW_ANSWERS = 5;

/** What the answers between two days come to, with the choice between adding them up and averaging them. */
function Between({
  days,
  asked,
  rule,
  onRule,
}: {
  days: Days;
  asked: Asked;
  rule: FormFigureRule;
  onRule: (rule: FormFigureRule) => void;
}) {
  const { state, retry } = useLoad(loadBetween, JSON.stringify(days));
  return (
    <WhenLoaded state={state} label="Adding up the answers" retry={retry}>
      {({ indicators, more }) => {
        const found = indicators.find(({ indicatorId }) => indicatorId === asked.indicatorId);
        if (found === undefined || found.answered === 0) {
          return (
            <p className="text-body text-ink">Nobody answered this question between these dates.</p>
          );
        }
        if (more) {
          return (
            <p className="text-body text-ink">
              There are too many responses between these dates to add up at once. Choose a shorter
              period.
            </p>
          );
        }
        const total = figureOf(found, 'total');
        const average = figureOf(found, 'average');
        return (
          <>
            {found.unit === 'percentage' ? (
              <p className="text-body text-ink">
                {`The average of ${answers(found.answered)} is ${average ?? ''}.`}
              </p>
            ) : (
              <RadioGroup
                legend={`The result to record, from ${answers(found.answered)}`}
                name="rule"
                id="rule"
                value={rule}
                onValueChange={(value) => {
                  onRule(value as FormFigureRule);
                }}
                options={[
                  { value: 'total', label: `The total: ${total ?? ''}` },
                  { value: 'average', label: `The average: ${average ?? ''}` },
                ]}
              />
            )}
            {found.answered < FEW_ANSWERS && (
              <Notice tone="warning" title="Very few people answered">
                <p>
                  Colleagues who see your outcomes but not these responses may be able to work out
                  what someone answered. Choose a longer period if that matters here.
                </p>
              </Notice>
            )}
          </>
        );
      }}
    </WhenLoaded>
  );
}

function RecordDialog({
  formId,
  asked,
  onClose,
  onSaved,
}: {
  formId: string;
  asked: Asked;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [rule, setRule] = useState<FormFigureRule>(usual(asked));
  const [programmeId, setProgrammeId] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const { state: programmes } = useLoad(loadProgrammes);
  const listed = programmes.status === 'ready' ? programmes.value : [];
  // Says how the figure was made until the member writes a note of their own.
  const shownNote = note ?? `${ruleWords[rule]} the answers to "${asked.question}".`;
  const form = useSubmit(
    ['periodStart', 'periodEnd', 'programmeId', 'note'],
    naming(topField, async () => {
      refuse(periodProblems(periodStart, periodEnd));
      await call(recordFormFigure, {
        body: {
          formId,
          indicatorId: asked.indicatorId,
          programmeId: programmeId === '' ? null : programmeId,
          periodStart,
          periodEnd,
          rule,
          note: shownNote,
        },
      });
      onSaved();
    }),
  );
  return (
    <FormDialog
      title="Record a result"
      description={`What people answered to "${asked.question}", as a result for ${asked.name}.`}
      submit="Record result"
      form={form}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="periodStart"
          label="Answers from"
          hint="The first day to count."
          error={form.errorFor('periodStart')}
        >
          <Input
            type="date"
            value={periodStart}
            onChange={(event) => {
              setPeriodStart(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="periodEnd"
          label="Answers to"
          hint="The last day to count."
          error={form.errorFor('periodEnd')}
        >
          <Input
            type="date"
            value={periodEnd}
            onChange={(event) => {
              setPeriodEnd(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      {periodStart !== '' && periodEnd !== '' && periodStart <= periodEnd && (
        <Between
          days={{ formId, from: periodStart, to: periodEnd }}
          asked={asked}
          rule={rule}
          onRule={setRule}
        />
      )}
      {listed.length > 0 && (
        <FormField
          id="programmeId"
          label="Programme"
          hint="Choose all programmes for a figure about your work as a whole."
          error={form.errorFor('programmeId')}
        >
          <Select
            value={programmeId}
            onChange={(event) => {
              setProgrammeId(event.currentTarget.value);
            }}
          >
            <option value="">All programmes</option>
            {listed.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField
        id="note"
        label="Note"
        optional
        hint="How you measured it, or anything a reader should know. Do not name anyone."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={3}
          value={shownNote}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** The key is the form and how many results were recorded here, joined by a space, so each is read again. */
const loadSoFar = (key: string) =>
  call(getFormFigures, { query: { formId: key.split(' ')[0] ?? '' } });

/** What a form's answers come to, shown only for a form that asks for an indicator. */
export function FormFiguresPanel({ formId }: { formId: string }) {
  const [recorded, setRecorded] = useState(0);
  const { state } = useLoad(loadSoFar, `${formId} ${String(recorded)}`);
  const canRecord = useCan('impact.results.manage');
  const [recording, setRecording] = useState<Asked | null>(null);
  if (state.status !== 'ready' || state.value.indicators.length === 0) return null;
  const { indicators, results, more, moreResults } = state.value;

  const indicatorOf = (row: Recorded) =>
    indicators.find(({ indicatorId }) => indicatorId === row.indicatorId);
  const columns: readonly Column<Asked>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
          {row.name}
          <span className="block text-sm font-normal text-muted">
            <Link to={frameworkPath(row.frameworkId)}>{row.framework}</Link>
          </span>
        </span>
      ),
    },
    {
      key: 'answered',
      header: 'Answers',
      align: 'end',
      cell: (row) => formatNumber(row.answered),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'end',
      cell: (row) => (row.unit === 'percentage' ? null : figureOf(row, 'total')) ?? <None />,
    },
    {
      key: 'average',
      header: 'Average',
      align: 'end',
      cell: (row) => figureOf(row, 'average') ?? <None />,
    },
    ...(canRecord
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Asked) =>
              row.answered === 0 ? null : (
                <RowButton
                  label="Record a result"
                  target={`for ${row.name}`}
                  onClick={() => {
                    setRecording(row);
                  }}
                />
              ),
          },
        ]
      : []),
  ];
  const resultColumns: readonly Column<Recorded>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-36 max-w-96 wrap-anywhere whitespace-normal">
          <Link to={frameworkPath(row.frameworkId)}>
            {indicatorOf(row)?.name ?? 'An indicator'}
          </Link>
        </span>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      cell: (row) => formatPeriod(row.periodStart, row.periodEnd),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: (row) => {
        const indicator = indicatorOf(row);
        return indicator === undefined
          ? formatNumber(row.value)
          : formatFigure(indicator, row.value);
      },
    },
  ];

  return (
    <Panel title="Figures for Impact">
      <p className="text-body text-muted">
        {`What people have answered so far to the questions that ask for an indicator. Nothing counts towards your outcomes until you record it.${more ? ' This form has a lot of responses, so these figures are of the newest.' : ''}`}
      </p>
      <p role="status" className="text-sm text-muted empty:hidden">
        {recorded > 0 && 'The result is recorded.'}
      </p>
      <DataTable
        caption="What the answers come to"
        captionHidden
        columns={columns}
        rows={indicators}
        rowKey={(row) => row.indicatorId}
      />
      {results.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          <h3 className="font-semibold text-ink">Results recorded</h3>
          <DataTable
            caption="Results recorded from this form, latest first"
            captionHidden
            columns={resultColumns}
            rows={results}
            rowKey={(row) => row.id}
          />
          {moreResults > 0 && (
            <p className="text-sm text-muted">
              And {moreResults} earlier {moreResults === 1 ? 'result' : 'results'}, on the
              framework&rsquo;s page.
            </p>
          )}
        </div>
      )}
      {recording !== null && (
        <RecordDialog
          formId={formId}
          asked={recording}
          onClose={() => {
            setRecording(null);
          }}
          onSaved={() => {
            setRecording(null);
            setRecorded((count) => count + 1);
          }}
        />
      )}
    </Panel>
  );
}
