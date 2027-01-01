// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Copying answers into an application from another of the same applicant's.
// They choose which one, read what would come across, and copy it. The form
// engine decides which questions are the same (carriedAnswers()), nothing
// already answered here is replaced, and the copy is saved like anything
// they type, so it can be changed or cleared afterwards.

import { ProblemError } from '@pixel-scientists/domain/api';
import { carriedAnswers, visibleFields } from '@pixel-scientists/domain/forms';
import {
  getApplication,
  listApplications,
  saveApplicationAnswers,
} from '@pixel-scientists/grants/contracts';
import type { Application, ApplicationSummary } from '@pixel-scientists/grants/contracts';
import {
  AnswerView,
  Button,
  EmptyState,
  Link,
  LoadingState,
  Notice,
  RadioGroup,
  buttonLook,
  useParams,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import { earlierOf, takesAnswers } from './earlier.ts';
import { questionsOn, savable, screensOf } from './form.ts';
import { dateOf } from './format.ts';
import { helpers } from './helpers.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { trackSave } from './reads.ts';
import { useStatusWord } from './status.tsx';
import { useKeptAnswers } from './useAutosave.ts';
import { loadingApplication, nameOf, noApplication, notDraft, placeOf } from './views.tsx';

const TITLE = 'Copy answers from another application';

const answersWord = (count: number) => `${String(count)} ${count === 1 ? 'answer' : 'answers'}`;

/** The button they pressed has gone, so what happened takes the focus. */
const focusOnce = (element: HTMLElement | null) => {
  element?.focus();
};

function Back({ applicationId, primary = false }: { applicationId: string; primary?: boolean }) {
  return (
    <div>
      <Link
        to={applicationPath(applicationId)}
        {...buttonLook(primary ? 'primary' : 'secondary', 'w-full sm:w-auto')}
      >
        Back to your application
      </Link>
    </div>
  );
}

/** What would come across from the application they chose, and the button that copies it. */
function Copying({
  application,
  from,
  onCopied,
}: {
  application: Application;
  from: Application;
  onCopied: (count: number) => void;
}) {
  const { id, form, answersVersion } = application;
  const { definition } = form;
  // What they typed in this window and have not saved counts as answered, and is kept.
  // Not if the application was saved from somewhere else since: the section asks about that.
  const draft = useKeptAnswers(application);
  const typed = (draft.moved ? application.answers : draft.values) as Application['answers'];
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');

  const found = carriedAnswers(
    { definition: from.form.definition, answers: from.answers },
    { definition, answers: typed },
  );
  const count = Object.keys(found).length;
  const copied = new Set(Object.keys(found));
  const sections = screensOf(definition).filter((each) => questionsOn(each, copied).length > 0);

  async function copy() {
    if (pending) return;
    setPending(true);
    setProblem('');
    const answers = { ...typed, ...found } as Application['answers'];
    const { body, held } = savable(definition, answers, application.answers);
    try {
      const { answersVersion: saved } = await trackSave(
        id,
        callApi(saveApplicationAnswers, {
          params: { applicationId: id },
          body: { basedOn: answersVersion, answers: body },
        }),
      );
      if (!draft.moved) {
        draft.follow(String(saved));
        if (held.length === 0) draft.discard();
        else draft.change(answers);
      }
      onCopied(count);
    } catch (error) {
      setProblem(
        error instanceof ProblemError && error.status === 409
          ? 'Your answers were saved somewhere else since you opened this page. Open it again to copy these.'
          : 'We could not copy the answers. Check your connection and try again.',
      );
      setPending(false);
    }
  }

  if (count === 0) {
    return (
      <Notice title="There is nothing to copy from this one">
        It has no answers to the questions you still have to answer here.
      </Notice>
    );
  }
  return (
    <>
      <Block title={`${answersWord(count)} to copy`}>
        <p className="max-w-prose text-body text-ink">
          Files are never copied, and neither is anything you confirm or agree to, or anything this
          application asks in a different way.
        </p>
        <AnswerView
          sections={sections}
          visible={visibleFields(definition, { ...typed, ...found }).filter((field) =>
            copied.has(field.id),
          )}
          answers={found}
          helpers={helpers}
          headingLevel="h3"
        />
      </Block>
      <div className="flex flex-col gap-3">
        <div>
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() => void copy()}
            aria-disabled={pending || undefined}
          >
            {pending ? 'Copying…' : `Copy ${answersWord(count)}`}
          </Button>
        </div>
        <p role="alert" className="text-body font-medium text-danger empty:hidden">
          {problem}
        </p>
      </div>
    </>
  );
}

/** Reads the application they chose, then shows what it has. */
function Chosen({
  application,
  fromId,
  onCopied,
}: {
  application: Application;
  fromId: string;
  onCopied: (count: number) => void;
}) {
  const load = useCallback(
    () => callApi(getApplication, { params: { applicationId: fromId } }),
    [fromId],
  );
  const { read, retry } = useRead(load);
  if (read.status === 'loading') return <LoadingState label="Loading its answers" />;
  if (read.status === 'failed') {
    return (
      <div className="flex flex-col gap-3" role="alert">
        <p className="text-body text-ink">
          We could not load its answers. Check that you are online, then try again.
        </p>
        <div>
          <Button onClick={retry}>Try again</Button>
        </div>
      </div>
    );
  }
  return <Copying application={application} from={read.data} onCopied={onCopied} />;
}

function Choose({
  application,
  earlier,
}: {
  application: Application;
  earlier: readonly ApplicationSummary[];
}) {
  const statusWord = useStatusWord();
  const [chosen, setChosen] = useState(earlier.length === 1 ? (earlier[0]?.id ?? '') : '');
  const [copied, setCopied] = useState<number | null>(null);

  if (copied !== null) {
    return (
      <>
        <div role="status" tabIndex={-1} ref={focusOnce} className="outline-none">
          <Notice tone="success" title={`We copied ${answersWord(copied)}`}>
            Read each one before you send your application, and change anything that is out of date.
          </Notice>
        </div>
        <Back applicationId={application.id} primary />
      </>
    );
  }
  if (earlier.length === 0) {
    return (
      <EmptyState
        title="You have no other applications"
        action={<Back applicationId={application.id} />}
      >
        <p>There is nothing to copy from yet.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <RadioGroup
        legend="Copy from"
        name="from"
        value={chosen}
        onValueChange={setChosen}
        options={earlier.map(({ id, round, submittedAt, updatedAt, status }) => ({
          value: id,
          label: <span className="[overflow-wrap:anywhere]">{nameOf({ round })}</span>,
          hint:
            submittedAt === null
              ? `${statusWord(status)}, last changed on ${dateOf(updatedAt)}`
              : `Sent on ${dateOf(submittedAt)}`,
        }))}
      />
      {chosen !== '' && (
        <Chosen key={chosen} application={application} fromId={chosen} onCopied={setCopied} />
      )}
      <Back applicationId={application.id} />
    </>
  );
}

interface Loaded {
  application: Application;
  applications: ApplicationSummary[];
}

function copyView({ application, applications }: Loaded): View {
  if (application.status !== 'in_progress') return notDraft(application);
  return {
    heading: {
      title: TITLE,
      ...placeOf(application, 'Copy answers'),
      intro: (
        <p>
          Where this application asks a question you have answered before, you can bring that answer
          across. Anything you have already answered here stays as it is.
        </p>
      ),
    },
    body: takesAnswers(application) ? (
      <Choose application={application} earlier={earlierOf(application, applications)} />
    ) : (
      <EmptyState
        title="Check you can apply first"
        action={<Back applicationId={application.id} />}
      >
        <p>Answer the first questions, then come back to copy the rest.</p>
      </EmptyState>
    ),
  };
}

function CopyAnswers() {
  const { applicationId = '' } = useParams();
  const load = useCallback(async (): Promise<Loaded> => {
    const [application, { applications }] = await Promise.all([
      callApi(getApplication, { params: { applicationId } }),
      callApi(listApplications, {}),
    ]);
    return { application, applications };
  }, [applicationId]);
  const { read, retry } = useRead(load);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={loadingApplication}
      missing={noApplication}
      view={copyView}
    />
  );
}

/** Copying answers from another application: `/applications/:applicationId/copy-answers`. */
export default function CopyAnswersPage() {
  return (
    <ApplyScreen>
      <CopyAnswers />
    </ApplyScreen>
  );
}
