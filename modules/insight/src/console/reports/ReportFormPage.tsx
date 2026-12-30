// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { monitoringQuestions } from '@pixel-scientists/domain/forms';
import {
  offeredWarehouseTableNames,
  opensTable,
  warehouseTables,
} from '@pixel-scientists/domain/warehouse';
import {
  Button,
  CheckboxGroup,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  RadioGroup,
  Select,
  Textarea,
  useCan,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSession,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { monitoringBreakdowns, reportKinds } from '../../contracts/index.ts';
import type { ReportDefinition } from '../../contracts/index.ts';
import { createReport, loadMonitoringRounds, loadReport, updateReport } from '../api.ts';
import {
  breakdownLabels,
  measureWords,
  moduleName,
  reportKindLabels,
  tableWords,
} from '../format.ts';
import { insightPath } from '../paths.ts';
import { FiltersField } from './FiltersField.tsx';
import { GroupsField } from './GroupsField.tsx';
import { canAddUp, columnsOf, draftOf, emptyDraft, inputOf } from './reportDraft.ts';
import type { Draft } from './reportDraft.ts';

const FIELDS = ['name', 'description', 'kind', 'source', 'measures', 'groupBy', 'filters'] as const;

/**
 * The warehouse's tables the member's role opens, under the tool each comes
 * from, in the model's order. A report being changed keeps the one it reads.
 */
function useTablesByTool(reads: string) {
  const { state } = useSession();
  const held = new Set<string>(state.status === 'ready' ? state.session.permissions : []);
  return [
    ...Map.groupBy(
      offeredWarehouseTableNames.filter((name) => name === reads || opensTable(name, held)),
      (name) => warehouseTables[name].module,
    ),
  ];
}

function Form({ before }: { before: ReportDefinition | null }) {
  const tablesByTool = useTablesByTool(before?.source ?? '');
  const tables: readonly string[] = tablesByTool.flatMap(([, names]) => names);
  /** A new report starts on a table its maker can read. */
  const started = (kind: Draft['kind']): Draft => {
    const draft = emptyDraft(kind);
    return kind === 'monitoring' || tables.includes(draft.source)
      ? draft
      : { ...draft, source: tables[0] ?? draft.source };
  };
  const initial = before === null ? started('warehouse') : draftOf(before);
  const [draft, setDraft] = useState<Draft>(initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  const navigate = useNavigate();
  const opened = useOpened(before);
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));
  useEffect(() => {
    if (savedId !== null) navigate(insightPath('report', { id: savedId }));
  }, [savedId, navigate]);

  const form = useSubmit(FIELDS, async () => {
    if (draft.kind === 'monitoring' && (draft.source === '' || draft.round === '')) {
      throw new ProblemError(400, 'Choose what to count and try again.', {
        errors: [
          ...(draft.source === '' ? [{ field: 'source', message: 'Choose a question.' }] : []),
          ...(draft.round === ''
            ? [{ field: 'filters', message: 'Choose a round, or a year of recruitment.' }]
            : []),
        ],
      });
    }
    const body = inputOf(draft, before);
    const saved =
      before === null
        ? await createReport(body)
        : await opened((options) => updateReport(before.id, body, options));
    setSavedId(saved.id);
  });

  const warehouse = draft.kind === 'warehouse';
  const columns = columnsOf(draft.source);
  const dropped =
    before?.kind === 'monitoring' &&
    Object.values(before.filters).some((filter) => filter.field !== 'round');

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {before === null ? (
        <RadioGroup
          legend="Kind of report"
          name="kind"
          id="kind"
          value={draft.kind}
          onValueChange={(kind) => {
            set({
              ...started(kind === 'monitoring' ? 'monitoring' : 'warehouse'),
              name: draft.name,
              description: draft.description,
            });
          }}
          options={reportKinds.map((kind) => ({ value: kind, label: reportKindLabels[kind] }))}
        />
      ) : (
        <p className="text-body text-ink">
          <span className="font-medium">Kind:</span> {reportKindLabels[draft.kind]}. The kind of a
          report cannot change.
        </p>
      )}
      <FormField label="Name" id="name" error={form.errorFor('name')}>
        <Input
          name="name"
          value={draft.name}
          onChange={(event) => {
            set({ name: event.target.value });
          }}
        />
      </FormField>
      <FormField label="Description" id="description" optional error={form.errorFor('description')}>
        <Textarea
          name="description"
          rows={3}
          value={draft.description}
          onChange={(event) => {
            set({ description: event.target.value });
          }}
        />
      </FormField>
      {warehouse ? (
        <>
          <FormField label="Table to read" id="source" error={form.errorFor('source')}>
            <Select
              name="source"
              value={draft.source}
              onChange={(event) => {
                set({
                  source: event.target.value,
                  measures: ['count'],
                  groupBy: [],
                  filters: [],
                });
              }}
            >
              {tablesByTool.map(([module, names]) => (
                <optgroup key={module} label={moduleName(module)}>
                  {names.map((name) => (
                    <option key={name} value={name}>
                      {tableWords(name)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </FormField>
          <CheckboxGroup
            legend="Count or add up"
            name="measures"
            id="measures"
            hint="Choose from 1 to 10."
            error={form.errorFor('measures')}
            values={draft.measures}
            onValuesChange={(measures) => {
              set({ measures });
            }}
            options={[
              { value: 'count', label: measureWords('count') },
              ...columns
                .filter(
                  ([name, { type }]) =>
                    canAddUp(name, type) || draft.measures.includes(`sum.${name}`),
                )
                .map(([name]) => ({
                  value: `sum.${name}`,
                  label: measureWords(`sum.${name}`),
                })),
            ]}
          />
          <GroupsField
            columns={columns}
            groups={draft.groupBy}
            error={form.errorFor('groupBy')}
            onChange={(groupBy) => {
              set({ groupBy });
            }}
          />
          <FiltersField
            source={draft.source}
            columns={columns.map(([name]) => name).filter((name) => name !== 'id')}
            filters={draft.filters}
            error={form.errorFor('filters')}
            onChange={(filters) => {
              set({ filters });
            }}
          />
        </>
      ) : (
        <>
          <FormField label="Question" id="source" error={form.errorFor('source')}>
            <Select
              name="source"
              value={draft.source}
              onChange={(event) => {
                set({ source: event.target.value });
              }}
            >
              <option value="">Choose a question</option>
              {[...monitoringQuestions.values()].map((question) => (
                <option key={question.id} value={question.id}>
                  {question.label}
                </option>
              ))}
            </Select>
          </FormField>
          <RoundField
            value={draft.round}
            error={form.errorFor('filters')}
            onChange={(round) => {
              set({ round });
            }}
          />
          <RadioGroup
            legend="Break down by"
            name="breakdown"
            id="groupBy"
            hint="A breakdown can be run once every applicant in the round has been told the decision. A year of recruitment has totals only."
            error={form.errorFor('groupBy')}
            value={draft.breakdown}
            onValueChange={(chosen) => {
              set({ breakdown: monitoringBreakdowns.find((value) => value === chosen) ?? '' });
            }}
            options={[
              { value: '', label: 'Nothing, only a total for each answer' },
              ...monitoringBreakdowns.map((value) => ({ value, label: breakdownLabels[value] })),
            ]}
          />
          {dropped && (
            <Notice tone="neutral" title="Saving counts one round">
              This report also had another filter, which reports cannot use yet. Saving keeps the
              round and drops the rest, so the report can run.
            </Notice>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {before === null ? 'Create report' : 'Save changes'}
        </Button>
        <Button
          onClick={() => {
            navigate(
              before === null ? insightPath('reports') : insightPath('report', { id: before.id }),
            );
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The rounds whose applicants are asked the monitoring questions, latest first. */
function RoundField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange: (round: string) => void;
}) {
  const { state, retry } = useLoad(loadMonitoringRounds);
  return (
    <WhenLoaded state={state} label="Loading what can be counted" retry={retry}>
      {({ rounds }) =>
        rounds.length === 0 && value === '' ? (
          <Notice tone="neutral" title="There is nothing to count yet">
            A round's equality monitoring form is chosen on the round's page. Once a round has one,
            and has closed, a report can count its answers. Recruitment asks its own questions, and
            a report can count them once a financial year is over.
          </Notice>
        ) : (
          <FormField
            label="Round, or year of recruitment"
            id="filters"
            hint="The report counts the answers once the round has closed or the year is over."
            error={error}
          >
            <Select
              name="filters"
              value={value}
              onChange={(event) => {
                onChange(event.target.value);
              }}
            >
              <option value="">Choose what to count</option>
              {rounds.map((round) => (
                <option key={round.id} value={round.id}>
                  {round.programmeTitle}: {round.title}
                </option>
              ))}
              {value !== '' && !rounds.some((round) => round.id === value) && (
                <option value={value}>One that no longer asks the questions</option>
              )}
            </Select>
          </FormField>
        )
      }
    </WhenLoaded>
  );
}

function Editing({ reportId }: { reportId: string }) {
  const { state, retry } = useLoad(loadReport, reportId);
  return (
    <WhenLoaded state={state} label="Loading the report" retry={retry}>
      {(report) => <Form before={report} />}
    </WhenLoaded>
  );
}

/** Makes a report, or changes the one named. Saving writes a new version on the server. */
export default function ReportFormPage({ reportId }: { reportId?: string }) {
  const canManage = useCan('insight.reports.manage');
  const title = reportId === undefined ? 'Create report' : 'Edit report';
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={title}
        breadcrumbs={[{ label: 'Reports', to: insightPath('reports') }, { label: title }]}
      />
      {!canManage ? (
        <Notice tone="neutral" icon="lock" title="You cannot set up reports">
          Ask an administrator at your organisation to give you the role that sets up reports.
        </Notice>
      ) : reportId === undefined ? (
        <Form before={null} />
      ) : (
        <Editing reportId={reportId} />
      )}
    </div>
  );
}
