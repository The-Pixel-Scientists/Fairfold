// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form a round's progress reports ask. It is built with the same
// builder as the application form, starting from the default (one box for
// the report's text), and saved whole when the manager says so. A report
// already owed keeps the form it was scheduled with, so saving changes only
// reports scheduled from now on. A report form asks no file question.

import { call } from '@pixel-scientists/domain/api';
import type { FormDefinition } from '@pixel-scientists/domain/forms';
import {
  Button,
  ErrorSummary,
  PageHeader,
  Tabs,
  Tag,
  useLeaveGuard,
  useLoad,
  WhenLoaded,
  useCan,
} from '@pixel-scientists/ui';
import {
  firstSelection,
  FormEditor,
  Preview,
  refusedProblems,
  summaryOf,
  useFieldLibrary,
} from '@pixel-scientists/ui/form-builder';
import type { Problem, Selection } from '@pixel-scientists/ui/form-builder';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useMemo, useState } from 'react';

import {
  asReportForm,
  getReportForm,
  reportMessages,
  saveReportForm,
} from '../../contracts/index.ts';
import type { Programme, ReportForm, Round } from '../../contracts/index.ts';
import { useReportIndicators } from '../extensions.tsx';
import { loadRound } from '../programme/loaders.ts';
import { grantFormRecords, loadFieldLibrary } from './loaders.ts';
import { LinkButton, ManagePage, useParam } from '../programme/Page.tsx';
import { PROGRAMMES_PATH, programmePath, roundPath } from '../programme/paths.ts';
import { checkDefinition } from './check.ts';
import { readFormFile } from './formFile.ts';
import { useHeadingFocus } from './useHeadingFocus.ts';

interface Page {
  round: Round;
  programme: Programme;
  form: ReportForm;
}

async function loadPage(roundId: string): Promise<Page> {
  const [{ round, programme }, form] = await Promise.all([
    loadRound(roundId),
    call(getReportForm, { params: { roundId } }),
  ]);
  return { round, programme, form };
}

/** Problems the builder's own check does not find: each file question, which a report cannot take. */
function reportProblems(definition: FormDefinition): Problem[] {
  return definition.sections.flatMap((section, s) =>
    section.fields.flatMap((field, f) =>
      field.type === 'file'
        ? [{ path: ['sections', s, 'fields', f], message: reportMessages.noFiles }]
        : [],
    ),
  );
}

function Editor({ round, programme, form }: Page) {
  const questionBank = useCan('platform.questions.manage');
  useHeadingFocus();
  const library = useFieldLibrary(loadFieldLibrary, grantFormRecords);
  const { state: indicators } = useLoad(useReportIndicators());
  const opened = useOpened({ updatedAt: form.updatedAt ?? null });
  const start = form.definition ?? form.defaultDefinition;
  const [definition, setDefinition] = useState<FormDefinition>(start);
  const [own, setOwn] = useState(form.definition !== null);
  const [saved, setSaved] = useState(() => JSON.stringify(form.definition));
  const [selection, setSelection] = useState<Selection>(() => firstSelection(start));
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<readonly Problem[]>([]);
  const [imported, setImported] = useState<{ attempt: number; messages: string[] }>({
    attempt: 0,
    messages: [],
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const checked = useMemo(() => checkDefinition(definition), [definition]);
  const problems = [
    ...checked.problems,
    ...(checked.definition === null ? [] : reportProblems(checked.definition)),
    ...refused,
  ];
  const current = own ? JSON.stringify(checked.definition ?? definition) : JSON.stringify(null);
  const dirty = current !== saved;
  useLeaveGuard(dirty);

  function edit(next: FormDefinition) {
    setDefinition(asReportForm(next));
    setOwn(true);
    setRefused([]);
    setNotice('');
  }

  async function save(next: FormDefinition | null) {
    if (busy) return;
    if (next !== null && problems.length > 0) {
      setAttempt((count) => count + 1);
      return;
    }
    setBusy(true);
    try {
      const result = await opened((options) =>
        call(
          saveReportForm,
          { params: { roundId: round.id }, body: { definition: next } },
          options,
        ),
      );
      const shown = result.definition ?? result.defaultDefinition;
      setDefinition(shown);
      setOwn(result.definition !== null);
      setSaved(JSON.stringify(result.definition));
      setAttempt(0);
      setRefused([]);
      if (next === null) setSelection(firstSelection(shown));
      setNotice(
        next === null
          ? 'Reports scheduled from now on ask the default form.'
          : 'Report form saved. Reports scheduled from now on ask it.',
      );
    } catch (error) {
      setRefused(refusedProblems(error));
      setAttempt((count) => count + 1);
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    const result = await readFormFile(file);
    if ('messages' in result) {
      setImported(({ attempt: count }) => ({ attempt: count + 1, messages: result.messages }));
      return;
    }
    setImported(({ attempt: count }) => ({ attempt: count, messages: [] }));
    edit(result.definition);
    setSelection(firstSelection(result.definition));
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Programmes', to: PROGRAMMES_PATH },
          { label: programme.title, to: programmePath(programme.id) },
          { label: round.title, to: roundPath(round.id) },
          { label: 'Progress report form' },
        ]}
        title="Progress report form"
        eyebrow={
          <Tag tone={own ? 'info' : 'neutral'}>{own ? 'Your own form' : 'The default form'}</Tag>
        }
        description={
          <>
            <span className="block">
              The questions grantees answer in each progress report for this round. A report already
              scheduled keeps the form it was scheduled with.
            </span>
            <span role="status" className="block font-medium text-ink">
              {dirty ? 'You have changes that are not saved.' : notice}
            </span>
          </>
        }
        actions={
          <>
            {own && (
              <Button
                variant="quiet"
                aria-disabled={busy || undefined}
                onClick={() => void save(null)}
              >
                Use the default form
              </Button>
            )}
            <Button
              variant="primary"
              aria-disabled={busy || undefined}
              onClick={() => void save(checked.definition)}
            >
              Save report form
            </Button>
            <LinkButton to={roundPath(round.id)}>Back to round</LinkButton>
          </>
        }
      />
      <ErrorSummary
        key={`problems-${String(attempt)}`}
        errors={summaryOf(attempt > 0 ? problems : [], definition, selection)}
      />
      <ErrorSummary
        key={`import-${String(imported.attempt)}`}
        title="We could not import this file"
        errors={imported.messages.map((message) => ({ fieldId: 'import-file', message }))}
      />
      <Tabs
        label="Report form views"
        tabs={[
          {
            id: 'edit',
            label: 'Edit form',
            content: (
              <FormEditor
                questionBank={questionBank}
                definition={definition}
                onChange={edit}
                selection={selection}
                onSelect={setSelection}
                problems={problems}
                showAll={attempt > 0}
                onImport={(file) => void importFile(file)}
                purpose="report"
                library={library}
                {...(indicators.status === 'ready' ? { indicators: indicators.value } : {})}
              />
            ),
          },
          {
            id: 'preview',
            label: 'Preview',
            content:
              checked.definition === null ? (
                <p className="text-body text-muted">Fix the problems to preview the form.</p>
              ) : (
                <Preview definition={checked.definition} />
              ),
          },
        ]}
      />
    </>
  );
}

function Loader({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadPage, roundId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Progress report form" />}
      <WhenLoaded state={state} label="Loading the report form" retry={retry}>
        {(page) => <Editor {...page} />}
      </WhenLoaded>
    </>
  );
}

/** The form a round's progress reports ask: `/rounds/:roundId/report-form`. */
export default function ReportFormPage() {
  return (
    <ManagePage title="Progress report form">
      <Loader roundId={useParam('roundId')} />
    </ManagePage>
  );
}
