// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One assessment: filled in until it is finished, and read only after that.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { validateAnswers, visibleFields } from '@pixel-scientists/domain/forms';
import type { Answers } from '@pixel-scientists/domain/forms';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  AnswerView,
  Button,
  DateInput,
  FormSection,
  Notice,
  PageHeader,
  Panel,
  Tag,
  useLeaveGuard,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { getCase, getCaseAssessment, isLive, saveCaseAssessment } from '../../contracts/index.ts';
import type { Assessment, Case } from '../../contracts/index.ts';
import { ConfirmDialog, Gate, nameOf, useParam } from '../Page.tsx';
import { casePath, CASES_PATH } from '../paths.ts';
import { formatDay } from '../words.ts';
import { helpers, savable } from './answers.ts';

const UNEXPECTED = 'Something went wrong and nothing was saved. Try again.';

async function loadPage({ caseId, assessmentId }: { caseId: string; assessmentId: string }) {
  const [record, assessment] = await Promise.all([
    call(getCase, { params: { caseId } }),
    call(getCaseAssessment, { params: { caseId, assessmentId } }),
  ]);
  return { record, assessment };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Header({ record, assessment }: { record: Case; assessment: Assessment }) {
  const finished = assessment.finishedAt !== null;
  return (
    <PageHeader
      breadcrumbs={[
        { label: 'Case Management', to: CASES_PATH },
        { label: record.reference, to: casePath(record.id) },
        { label: assessment.name },
      ]}
      eyebrow={`${record.reference}, ${record.clientName}`}
      title={assessment.name}
      description={
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={finished ? 'success' : 'warning'}>
            {finished ? 'Finished' : 'Not finished'}
          </Tag>
          {`Done ${formatDay(assessment.doneOn)} by ${nameOf(assessment.by)}`}
        </span>
      }
    />
  );
}

function Read({ assessment }: { assessment: Assessment }) {
  const { definition, answers } = assessment;
  return (
    <Panel>
      <AnswerView
        sections={definition.sections}
        visible={visibleFields(definition, answers)}
        answers={answers}
        helpers={helpers}
        headingLevel="h2"
      />
    </Panel>
  );
}

function FillIn({ record, assessment }: { record: Case; assessment: Assessment }) {
  const navigate = useNavigate();
  const { definition } = assessment;
  const params = { caseId: record.id, assessmentId: assessment.id };
  const opened = useOpened(assessment);
  const [answers, setAnswers] = useState<Answers>(assessment.answers);
  const [doneOn, setDoneOn] = useState<string | null>(assessment.doneOn);
  const [saved, setSaved] = useState<{ answers: Answers; doneOn: string | null }>({
    answers: assessment.answers,
    doneOn: assessment.doneOn,
  });
  const [problems, setProblems] = useState<{ list: FieldProblem[]; attempt: number }>({
    list: [],
    attempt: 0,
  });
  const [refused, setRefused] = useState<{ detail: string; dateError?: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(false);
  const { body, held } = savable(definition, answers, saved.answers);
  const dirty = !same(body, saved.answers) || doneOn !== saved.doneOn || held.length > 0;
  useLeaveGuard(dirty && !done);
  // Goes back only once the guard above has gone with the render that finished it.
  useEffect(() => {
    if (done) navigate(casePath(record.id));
  }, [done, navigate, record.id]);

  const show = (list: FieldProblem[]) => {
    setProblems(({ attempt }) => ({ list, attempt: attempt + 1 }));
  };

  async function send(finish: boolean) {
    const sent = { doneOn: doneOn ?? '', answers: body as Record<string, never>, finish };
    await opened((options) => call(saveCaseAssessment, { params, body: sent }, options));
  }

  async function save() {
    if (pending) return;
    setPending(true);
    setRefused(null);
    try {
      await send(false);
      setSaved({ answers: body, doneOn });
      if (held.length > 0) {
        show(held.map((field) => ({ field, message: 'Fix this answer so it can be saved.' })));
      } else {
        setProblems(({ attempt }) => ({ list: [], attempt }));
      }
    } catch (error) {
      if (error instanceof ProblemError) {
        const date = error.errors.find(({ field }) => field === 'body.doneOn');
        setRefused({
          detail: error.detail,
          ...(date === undefined ? {} : { dateError: date.message }),
        });
        const list = error.errors
          .filter(({ field }) => field.startsWith('body.answers.'))
          .map(({ field, message }) => ({
            field: field.slice('body.answers.'.length),
            message,
          }));
        if (list.length > 0) show(list);
      } else {
        setRefused({ detail: UNEXPECTED });
      }
    } finally {
      setPending(false);
    }
  }

  function askToFinish() {
    const missing = validateAnswers(definition, answers, 'submit');
    if (missing.length > 0) {
      show(missing);
      return;
    }
    setConfirming(true);
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        askToFinish();
      }}
      className="flex max-w-3xl flex-col gap-10"
    >
      {refused !== null && (
        <div role="alert">
          <Notice tone="danger" title={refused.detail} />
        </div>
      )}
      <DateInput
        id="doneOn"
        legend="Date of the assessment"
        value={doneOn}
        error={refused?.dateError}
        onChange={setDoneOn}
      />
      {definition.sections.map((section) => (
        <FormSection
          key={section.id}
          section={section}
          visible={visibleFields(definition, answers)}
          answers={answers}
          problems={problems.list}
          attempt={problems.attempt}
          helpers={helpers}
          onChange={(fieldId, value) => {
            setAnswers((current) => ({ ...current, [fieldId]: value }));
          }}
        />
      ))}
      <div className="flex flex-col items-start gap-3 border-t border-divider pt-6">
        <p role="status" className="text-sm text-muted">
          {dirty
            ? 'You have changes that are not saved.'
            : 'Everything is saved. You can leave and come back.'}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            aria-disabled={pending || undefined}
            onClick={() => {
              void save();
            }}
          >
            Save for later
          </Button>
          <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
            Finish the assessment
          </Button>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Finish this assessment?"
          description="It cannot be changed after this. To record something new, start another one."
          submit="Finish it"
          tone="primary"
          action={async () => {
            await send(true);
            setDone(true);
          }}
          onClose={() => {
            setConfirming(false);
          }}
        />
      )}
    </form>
  );
}

function Loader({ caseId, assessmentId }: { caseId: string; assessmentId: string }) {
  const [key] = useState({ caseId, assessmentId });
  const { state, retry } = useLoad(loadPage, key);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Assessment" />}
      <WhenLoaded state={state} label="Loading the assessment" retry={retry}>
        {({ record, assessment }) => (
          <>
            <Header record={record} assessment={assessment} />
            {assessment.finishedAt === null && record.can.work && isLive(record.state) ? (
              <FillIn record={record} assessment={assessment} />
            ) : (
              <Read assessment={assessment} />
            )}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function AssessmentPage() {
  const caseId = useParam('caseId');
  const assessmentId = useParam('assessmentId');
  return (
    <Gate permission="cases.cases.read" title="Assessment">
      <Loader key={assessmentId} caseId={caseId} assessmentId={assessmentId} />
    </Gate>
  );
}
