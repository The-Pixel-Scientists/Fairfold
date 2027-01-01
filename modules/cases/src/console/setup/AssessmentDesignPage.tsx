// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The questions of one assessment, with the builder every form uses. A
// draft is saved until it is published, and only then do new assessments
// use it.

import { call } from '@pixel-scientists/domain/api';
import { fieldsOf, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import type { FormDefinition } from '@pixel-scientists/domain/forms';
import {
  Button,
  ErrorSummary,
  PageHeader,
  Tabs,
  Tag,
  useCan,
  useLeaveGuard,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import {
  firstSelection,
  FormEditor,
  inWords,
  Preview,
  problemsOf,
  refusedProblems,
  summaryOf,
} from '@pixel-scientists/ui/form-builder';
import type { Problem, Selection } from '@pixel-scientists/ui/form-builder';
import { useMemo, useState } from 'react';

import {
  caseRefusals,
  getAssessmentForm,
  publishAssessmentForm,
  saveAssessmentDraft,
} from '../../contracts/index.ts';
import type { AssessmentDesign } from '../../contracts/index.ts';
import { ConfirmDialog, Gate, useParam } from '../Page.tsx';
import { ASSESSMENTS_PATH, CASES_PATH } from '../paths.ts';

const loadDesign = (formId: string) => call(getAssessmentForm, { params: { formId } });

const NOT_A_FORM = 'This file is not a form. Choose a form file that was saved from this tool.';

/** The definition as the server will read it, or the problems that stop it, in the same words. */
function check(definition: FormDefinition): {
  definition: FormDefinition | null;
  problems: Problem[];
} {
  const result = formDefinitionSchema.safeParse(definition);
  if (!result.success) return { definition: null, problems: problemsOf(result.error.issues) };
  const files = result.data.sections.flatMap((section, s) =>
    section.fields.flatMap((field, f) =>
      field.type === 'file'
        ? [{ path: ['sections', s, 'fields', f], message: caseRefusals.noFiles }]
        : [],
    ),
  );
  return { definition: result.data, problems: files };
}

async function readFile(file: File): Promise<FormDefinition | string[]> {
  let content: unknown;
  try {
    content = JSON.parse(await file.text());
  } catch {
    return [NOT_A_FORM];
  }
  if (typeof content !== 'object' || content === null || !('definition' in content)) {
    return [NOT_A_FORM];
  }
  const result = formDefinitionSchema.safeParse(content.definition);
  return result.success ? result.data : problemsOf(result.error.issues, 1).map(inWords);
}

/** An assessment by when its questions last changed, which is what saving a draft checks. */
const questionsOf = (design: AssessmentDesign) => ({
  design,
  updatedAt: design.definitionUpdatedAt,
});

function Editor({ first }: { first: AssessmentDesign }) {
  const questionBank = useCan('platform.questions.manage');
  const [design, setDesign] = useState(first);
  const opened = useOpened(questionsOf(first));
  const [definition, setDefinition] = useState<FormDefinition>(first.definition);
  const [saved, setSaved] = useState(() => JSON.stringify(first.definition));
  const [selection, setSelection] = useState<Selection>(() => firstSelection(first.definition));
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<readonly Problem[]>([]);
  const [imported, setImported] = useState<{ attempt: number; messages: string[] }>({
    attempt: 0,
    messages: [],
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [publishing, setPublishing] = useState(false);

  const checked = useMemo(() => check(definition), [definition]);
  const problems = [...checked.problems, ...refused];
  const dirty = JSON.stringify(definition) !== saved;
  useLeaveGuard(dirty);

  function edit(next: FormDefinition) {
    setDefinition(next);
    setRefused([]);
    setNotice('');
  }

  /** Saves the draft if it changed. Says whether the server has it now. */
  async function save(): Promise<boolean> {
    if (busy) return false;
    // What the server refused is for it to say again.
    if (checked.definition === null || checked.problems.length > 0) {
      setAttempt((count) => count + 1);
      return false;
    }
    if (!dirty) return true;
    setBusy(true);
    try {
      const body = { definition: checked.definition };
      const { design: result } = await opened(async (options) =>
        questionsOf(
          await call(saveAssessmentDraft, { params: { formId: design.id }, body }, options),
        ),
      );
      setDesign(result);
      setDefinition(result.definition);
      setSaved(JSON.stringify(result.definition));
      setAttempt(0);
      setNotice('Draft saved.');
      return true;
    } catch (error) {
      setRefused(refusedProblems(error));
      setAttempt((count) => count + 1);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    const result = await readFile(file);
    if (Array.isArray(result)) {
      setImported(({ attempt: count }) => ({ attempt: count + 1, messages: result }));
      return;
    }
    setImported(({ attempt: count }) => ({ attempt: count, messages: [] }));
    edit(result);
    setSelection(firstSelection(result));
  }

  const questions = fieldsOf(definition).length;
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Case Management', to: CASES_PATH },
          { label: 'Assessments', to: ASSESSMENTS_PATH },
          { label: design.name },
        ]}
        title={design.name}
        eyebrow={
          <Tag tone={design.version === null ? 'warning' : 'success'}>
            {design.version === null
              ? 'Not published yet'
              : `Version ${String(design.version)} in use`}
          </Tag>
        }
        description={
          <>
            <span className="block">
              Everyone who can open a case reads all of its assessments. Ask only for what you will
              use.
            </span>
            <span role="status" className="block font-medium text-ink">
              {dirty
                ? 'You have changes that are not saved.'
                : notice || (design.hasDraft ? 'This is a draft. Staff do not see it yet.' : '')}
            </span>
          </>
        }
        actions={
          <>
            <Button aria-disabled={busy || undefined} onClick={() => void save()}>
              Save draft
            </Button>
            <Button
              variant="primary"
              aria-disabled={busy || (!dirty && !design.hasDraft) || undefined}
              onClick={() => {
                if (!dirty && !design.hasDraft) return;
                void save().then((done) => {
                  if (done) setPublishing(true);
                });
              }}
            >
              Publish
            </Button>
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
        label="Assessment views"
        tabs={[
          {
            id: 'edit',
            label: 'Questions',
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
                purpose="assessment"
              />
            ),
          },
          {
            id: 'preview',
            label: 'Preview',
            content:
              checked.definition === null ? (
                <p className="text-body text-muted">Fix the problems to preview the questions.</p>
              ) : (
                <Preview definition={checked.definition} />
              ),
          },
        ]}
      />
      {publishing && (
        <ConfirmDialog
          title={`Publish ${design.name}?`}
          description={`New assessments ask these ${String(questions)} questions from now on. Those already started keep the version they were started with.`}
          submit="Publish"
          tone="primary"
          action={async () => {
            // Publishing changes the questions' time, so the next draft goes by the new one.
            const { design: result } = await opened(async () =>
              questionsOf(await call(publishAssessmentForm, { params: { formId: design.id } })),
            );
            setDesign(result);
            setNotice(`Version ${String(result.version)} is published.`);
            setPublishing(false);
          }}
          onClose={() => {
            setPublishing(false);
          }}
        />
      )}
    </>
  );
}

function Loader({ formId }: { formId: string }) {
  const { state, retry } = useLoad(loadDesign, formId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Assessment questions" />}
      <WhenLoaded state={state} label="Loading the questions" retry={retry}>
        {(design) => <Editor first={design} />}
      </WhenLoaded>
    </>
  );
}

export default function AssessmentDesignPage() {
  const formId = useParam('formId');
  return (
    <Gate permission="cases.settings.manage" title="Assessment questions">
      <Loader key={formId} formId={formId} />
    </Gate>
  );
}
