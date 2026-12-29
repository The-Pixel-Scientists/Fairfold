// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On the figures page of Case Management: the results recorded from one
// service's cases, and a way to record another. The member chooses the
// months, what to count and the indicator. The server counts again as it
// records; correcting or removing a result stays on the framework's page.

import { call } from '@pixel-scientists/domain/api';
import { addMonths, formatDay, formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  FormField,
  Link,
  Panel,
  Select,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  CASEWORK_MONTHS,
  getCaseworkFigures,
  impactMessages,
  recordCaseworkFigure,
} from '../contracts/index.ts';
import type { CaseworkFigures } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog } from './Page.tsx';
import { frameworkPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { formatFigure, formatPeriod } from './words.ts';

type Count = CaseworkFigures['counts'][number];
type Recorded = CaseworkFigures['results'][number];

const monthName = (month: string) => formatDay(`${month}-01`, { month: 'long', year: 'numeric' });

/** The months that can be counted, the latest first. */
const monthsBack = (last: string) =>
  Array.from({ length: CASEWORK_MONTHS }, (_, index) =>
    addMonths(`${last}-01`, -index).slice(0, 7),
  );

/** What names one count in the list of them. */
const keyOf = ({ measure, outcomeId }: Count) => `${measure} ${outcomeId ?? ''}`;

const wholeWords = {
  referred: 'Referrals received',
  opened: 'Cases started',
  closed: 'Cases closed',
} as const;

function countWords({ measure, outcome }: Count): string {
  if (measure === 'reached') return `Reached: ${outcome ?? ''}`;
  if (measure === 'reached_or_partly') return `Reached or partly reached: ${outcome ?? ''}`;
  return wholeWords[measure];
}

interface Months {
  serviceId: string;
  from: string;
  to: string;
}

const loadBetween = (key: string) => call(getCaseworkFigures, { query: JSON.parse(key) as Months });

/** What the count comes to over the months chosen. */
function Comes({ months, what }: { months: Months; what: Count }) {
  const { state, retry } = useLoad(loadBetween, JSON.stringify(months));
  return (
    <WhenLoaded state={state} label="Counting" retry={retry}>
      {({ counts }) => {
        const found = counts.find((one) => keyOf(one) === keyOf(what));
        return (
          <p className="text-body text-ink">
            {found === undefined || found.count === null
              ? 'This comes to fewer than five cases, which could point to a person, so it cannot be recorded. Choose more months.'
              : `The result to record is ${formatNumber(found.count)}.`}
          </p>
        );
      }}
    </WhenLoaded>
  );
}

function RecordDialog({
  serviceId,
  figures,
  onClose,
  onSaved,
}: {
  serviceId: string;
  figures: CaseworkFigures;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { service, lastMonth, indicators, counts } = figures;
  const [from, setFrom] = useState(lastMonth);
  const [to, setTo] = useState(lastMonth);
  const [picked, setPicked] = useState('');
  const [indicatorId, setIndicatorId] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const what = counts.find((one) => keyOf(one) === picked);
  // Says what was counted until the member writes a note of their own.
  const shownNote =
    note ??
    (what === undefined ? '' : `${countWords(what)}. Counted from the cases in ${service}.`);
  const form = useSubmit(
    ['from', 'to', 'measure', 'indicatorId', 'note'],
    naming(
      // An outcome is chosen in the same list as what to count.
      (field) => (topField(field) === 'outcomeId' ? 'measure' : topField(field)),
      async () => {
        refuse([
          ...(from <= to ? [] : [{ field: 'to', message: impactMessages.monthOrder }]),
          ...(what === undefined ? [{ field: 'measure', message: 'Choose what to count.' }] : []),
          ...(indicatorId === ''
            ? [{ field: 'indicatorId', message: 'Choose an indicator.' }]
            : []),
        ]);
        if (what === undefined) return;
        await call(recordCaseworkFigure, {
          body: {
            serviceId,
            indicatorId,
            measure: what.measure,
            outcomeId: what.outcomeId,
            from,
            to,
            note: shownNote,
          },
        });
        onSaved();
      },
    ),
  );
  const monthPicker = (
    id: 'from' | 'to',
    label: string,
    value: string,
    onChange: (month: string) => void,
  ) => (
    <FormField id={id} label={label} error={form.errorFor(id)}>
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {monthsBack(lastMonth).map((month) => (
          <option key={month} value={month}>
            {monthName(month)}
          </option>
        ))}
      </Select>
    </FormField>
  );
  return (
    <FormDialog
      title="Record a result"
      description={`A count of the cases in ${service}, as a result in Impact.`}
      submit="Record result"
      form={form}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {monthPicker('from', 'First month', from, setFrom)}
        {monthPicker('to', 'Last month', to, setTo)}
      </div>
      <FormField id="measure" label="What to count" error={form.errorFor('measure')}>
        <Select
          value={picked}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
        >
          <option value="">Choose what to count</option>
          <optgroup label="All cases">
            {counts
              .filter(({ outcomeId }) => outcomeId === null)
              .map((one) => (
                <option key={keyOf(one)} value={keyOf(one)}>
                  {countWords(one)}
                </option>
              ))}
          </optgroup>
          <optgroup label="Cases closed, by outcome">
            {counts
              .filter(({ outcomeId }) => outcomeId !== null)
              .map((one) => (
                <option key={keyOf(one)} value={keyOf(one)}>
                  {countWords(one)}
                </option>
              ))}
          </optgroup>
        </Select>
      </FormField>
      <FormField
        id="indicatorId"
        label="Indicator"
        hint="Only those that count things or people are listed."
        error={form.errorFor('indicatorId')}
      >
        <Select
          value={indicatorId}
          onChange={(event) => {
            setIndicatorId(event.currentTarget.value);
          }}
        >
          <option value="">Choose an indicator</option>
          {[...new Set(indicators.map(({ outcome }) => outcome))].map((outcome) => (
            <optgroup key={outcome} label={outcome}>
              {indicators
                .filter((one) => one.outcome === outcome)
                .map((one) => (
                  <option key={one.indicatorId} value={one.indicatorId}>
                    {one.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      </FormField>
      {what !== undefined && from <= to && <Comes months={{ serviceId, from, to }} what={what} />}
      <FormField
        id="note"
        label="Note"
        optional
        hint="Anything a reader should know about the count. Do not name anyone."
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

const resultColumns: readonly Column<Recorded>[] = [
  {
    key: 'indicator',
    header: 'Indicator',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-36 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={frameworkPath(row.frameworkId)}>{row.indicator}</Link>
      </span>
    ),
  },
  { key: 'period', header: 'Period', cell: (row) => formatPeriod(row.periodStart, row.periodEnd) },
  { key: 'value', header: 'Result', align: 'end', cell: (row) => formatFigure(row, row.value) },
];

/** The key is the service and how many results were recorded here, joined by a space, so each is read again. */
const loadSoFar = (key: string) =>
  call(getCaseworkFigures, { query: { serviceId: key.split(' ')[0] ?? '' } });

function ServiceFigures({ serviceId }: { serviceId: string }) {
  const [recorded, setRecorded] = useState(0);
  const { state, retry } = useLoad(loadSoFar, `${serviceId} ${String(recorded)}`);
  const canRecord = useCan('impact.results.manage');
  const [recording, setRecording] = useState(false);
  return (
    <WhenLoaded state={state} label="Reading the results" retry={retry}>
      {(figures) => {
        const { framework, indicators, results, moreResults } = figures;
        return (
          <div className="flex flex-col gap-4">
            <p className="max-w-prose text-body text-ink">
              {framework === null ? (
                'This service has no framework in use, so its cases cannot be recorded as results. Someone who manages Case Management can choose one under Services.'
              ) : indicators.length === 0 ? (
                <>
                  <Link to={frameworkPath(framework.id)}>{framework.name}</Link> has no indicator
                  that counts things or people. Add one there to record this service&rsquo;s cases.
                </>
              ) : (
                <>
                  This service works towards{' '}
                  <Link to={frameworkPath(framework.id)}>{framework.name}</Link>. Nothing counts
                  towards it until someone records it here.
                </>
              )}
            </p>
            <p role="status" className="text-sm text-muted empty:hidden">
              {recorded > 0 && 'The result is recorded.'}
            </p>
            {results.length > 0 && (
              <DataTable
                caption="Results recorded from this service, latest first"
                columns={resultColumns}
                rows={results}
                rowKey={(row) => row.id}
              />
            )}
            {moreResults > 0 && (
              <p className="text-sm text-muted">
                And {moreResults} earlier {moreResults === 1 ? 'result' : 'results'}, on the
                framework&rsquo;s page.
              </p>
            )}
            {canRecord && indicators.length > 0 && (
              <div>
                <Button
                  onClick={() => {
                    setRecording(true);
                  }}
                >
                  Record a result
                </Button>
              </div>
            )}
            {recording && (
              <RecordDialog
                serviceId={serviceId}
                figures={figures}
                onClose={() => {
                  setRecording(false);
                }}
                onSaved={() => {
                  setRecording(false);
                  setRecorded((count) => count + 1);
                }}
              />
            )}
          </div>
        );
      }}
    </WhenLoaded>
  );
}

/** What a service's cases have been recorded as in Impact, once one service is chosen. */
export function CaseworkFiguresPanel({ serviceId }: { serviceId: string | undefined }) {
  const canRecord = useCan('impact.results.manage');
  if (serviceId === undefined && !canRecord) return null;
  return (
    <Panel title="Results for Impact">
      {serviceId === undefined ? (
        <p className="max-w-prose text-body text-ink">
          Choose a service at the top of this page to record its numbers as results in Impact.
        </p>
      ) : (
        <ServiceFigures key={serviceId} serviceId={serviceId} />
      )}
    </Panel>
  );
}
