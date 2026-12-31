// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One screen of questions: the eligibility questions, or one section of the
// form. Answers save as they change and when the person leaves, and say so.
// "Save and continue" never blocks on a question left empty, since the check
// page lists those, but it does not move on from an answer that cannot be saved.
// Answers typed here before and never saved are offered beside newer saved ones.
// Files are sent as they are chosen and do not wait for, or hold up, a save.

import { checkEligibility, visibleFields } from '@pixel-scientists/domain/forms';
import { checkApplicationEligibility } from '@pixel-scientists/grants/contracts';
import type { Application, AttachmentView, Eligibility } from '@pixel-scientists/grants/contracts';
import {
  Button,
  EligibilityStop,
  FormSection,
  HeldAnswers,
  Link,
  Meter,
  SaveStatus,
  SectionProgress,
  buttonLook,
  useLeaveGuard,
  useLocation,
  useNavigate,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { applicationPath, cameFromCheck, checkPath, sectionPath } from '../paths.ts';
import { PageIntro } from '../PageColumn.tsx';
import { PortalBreadcrumbs } from '../PortalBreadcrumbs.tsx';
import { ChooseAnswers, keptWords } from './ChooseAnswers.tsx';
import type { Choice } from './ChooseAnswers.tsx';
import { useFiles } from './files.ts';
import {
  ELIGIBILITY_SCREEN,
  differentAnswers,
  heldAnswers,
  isAnswered,
  problemsOf,
  questionOf,
  questionsOn,
  shownIds,
  partsAfterSections,
  shownScreens,
  withFiles,
} from './form.ts';
import type { Screen } from './form.ts';
import { helpers } from './helpers.ts';
import { PageTitle, useArrivalFocus } from './parts.tsx';
import { useAutosave, useKeptAnswers } from './useAutosave.ts';
import { crumbs } from './views.tsx';

export interface QuestionsScreenProps {
  application: Application;
  screen: Screen;
  /** The files attached when the page loaded. */
  files: readonly AttachmentView[];
  /** Reads the application again, to show the latest saved answers. */
  reload: () => void;
}

type Stopped = Extract<Eligibility, { status: 'stopped' }>;

/** The questions, or first the choice when the application was saved elsewhere since something was typed here. */
export function QuestionsScreen(props: QuestionsScreenProps) {
  const { application, screen } = props;
  const { definition } = application.form;
  const kept = useKeptAnswers(application);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [different] = useState(() =>
    kept.moved ? differentAnswers(definition, kept.values, application.answers) : new Set<string>(),
  );
  if (different.size === 0 || choice !== null) return <Questions {...props} choice={choice} />;
  return (
    <>
      <PageTitle title={screen.title} />
      <PageIntro title={screen.title} breadcrumbs={crumbs(application, screen.title)} />
      <ChooseAnswers
        what="application"
        definition={definition}
        saved={application.answers}
        savedAt={application.updatedAt}
        typed={kept.values}
        different={different}
        onChoose={(chosen) => {
          if (chosen === 'typed') kept.follow(String(application.answersVersion));
          else kept.discard();
          setChoice(chosen);
        }}
      >
        <div>
          <Link
            to={applicationPath(application.id)}
            {...buttonLook('secondary', 'w-full sm:w-auto')}
          >
            Back to your application
          </Link>
        </div>
      </ChooseAnswers>
    </>
  );
}

function Questions({
  application,
  screen,
  files,
  reload,
  choice,
}: QuestionsScreenProps & { choice: Choice | null }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const autosave = useAutosave(application);
  const attached = useFiles(application.id, files);
  const { definition } = application.form;
  const answers = withFiles(definition, autosave.answers, attached.form.files);
  const eligibility = screen.id === ELIGIBILITY_SCREEN;
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [refused, setRefused] = useState<Stopped | null>(null);
  useArrivalFocus();

  // The button they chose with has gone, so the words about their choice take the focus.
  const chosen = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (choice !== null) chosen.current?.focus();
  }, [choice]);
  const opened = choice ?? (autosave.restored ? 'typed' : null);

  const unsaved = autosave.stale || autosave.held.length > 0 || autosave.status.status === 'failed';
  useLeaveGuard(
    unsaved || attached.uploading,
    attached.uploading
      ? 'A file is still uploading. If you leave this page, it will not be added.'
      : 'Some of your answers are not saved. If you leave this page, you may lose them.',
  );

  const ids = new Set(screen.fields.map(({ id }) => id));
  // Only a question on this screen has a field to go to.
  const heldBack = heldAnswers(definition, answers, autosave.held).map(({ fieldId, ...answer }) =>
    ids.has(answer.id) ? { ...answer, fieldId } : answer,
  );
  const documents = questionsOn(screen, shownIds(definition, answers)).filter(
    ({ type }) => type === 'file',
  );
  const added = documents.filter(({ id }) => isAnswered(answers[id])).length;
  const mode = eligibility ? 'submit' : 'draft';
  const found = () =>
    problemsOf(definition, answers, mode).filter((problem) => ids.has(questionOf(problem)));
  const result = eligibility ? checkEligibility(definition, answers) : null;
  const stop = result?.status === 'stopped' ? result : refused;

  // An answer that stops the applicant puts the notice below every question,
  // which on a phone is off the screen. It is brought into view when it
  // appears, and not as the page opens. Focus stays on the answer.
  const stopBox = useRef<HTMLDivElement>(null);
  const stoppedBy = stop?.fieldId ?? null;
  const stoppedBefore = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const before = stoppedBefore.current;
    stoppedBefore.current = stoppedBy;
    if (before === undefined || stoppedBy === null || before === stoppedBy) return;
    const box = stopBox.current;
    if (box === null) return;
    const { top, bottom } = box.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) box.scrollIntoView({ block: 'nearest' });
  }, [stoppedBy]);

  /** Saves, then goes on. Moving on to the next screen also needs answers that can be saved. */
  async function carryOn(to: string, moveOn: boolean) {
    if (pending) return;
    if (moveOn && found().length > 0) {
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      if (!(await autosave.save())) return;
      if (moveOn && eligibility) {
        const checked = await callApi(checkApplicationEligibility, {
          params: { applicationId: application.id },
        });
        if (checked.status === 'stopped') {
          setRefused(checked);
          return;
        }
        if (checked.status === 'incomplete') {
          setMessage('Answer every question on this page, then try again.');
          return;
        }
      }
      navigate(to);
    } catch {
      setMessage('We could not check your answers. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  // Where "Save and continue" goes depends on the answers, which can show or hide the sections after this one.
  const listed = shownScreens(definition, answers);
  const sections = listed.filter(({ id }) => id !== ELIGIBILITY_SCREEN);
  const at = sections.findIndex(({ id }) => id === screen.id);
  const following = sections[at + 1];
  // The number is the section's place on the application's task list, which
  // starts with the check that you can apply and ends with the budget and the
  // countries where the round asks for them, so the two always agree.
  const before = listed.length - sections.length;
  const step = eligibility
    ? undefined
    : {
        current: before + Math.max(at, 0) + 1,
        total: listed.length + partsAfterSections(application),
      };
  let next = { to: applicationPath(application.id), label: 'Save and continue' };
  if (!eligibility) {
    // Somebody who came to change one answer from "Check your answers" goes back there.
    next =
      following === undefined || cameFromCheck(search)
        ? { to: checkPath(application.id), label: 'Save and check your answers' }
        : { ...next, to: sectionPath(application.id, following.id) };
  }

  return (
    <>
      <PageTitle
        title={
          step
            ? `Section ${String(step.current)} of ${String(step.total)}: ${screen.title}`
            : screen.title
        }
      />
      <div className="flex flex-col gap-5">
        <PortalBreadcrumbs items={crumbs(application, screen.title)} />
        {step && <SectionProgress current={step.current} total={step.total} />}
        {documents.length > 1 && (
          <Meter
            label="Documents added"
            value={added}
            max={documents.length}
            valueText={`${String(added)} of ${String(documents.length)}`}
          />
        )}
      </div>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void carryOn(next.to, true);
        }}
        className="flex flex-col gap-10"
      >
        {opened !== null && (
          <p
            ref={chosen}
            tabIndex={choice === null ? undefined : -1}
            className="max-w-prose rounded-md border border-divider bg-accent-soft p-4 text-body text-ink"
          >
            {keptWords[opened]}
          </p>
        )}
        <FormSection
          section={screen}
          visible={visibleFields(definition, answers)}
          answers={answers}
          problems={attempt > 0 ? found() : []}
          attempt={attempt}
          helpers={helpers}
          files={attached.form}
          headingLevel="h1"
          onChange={(fieldId, value) => {
            setRefused(null);
            autosave.change(fieldId, value);
          }}
        />

        {attached.removeFailed && (
          <p role="alert" className="max-w-prose text-body font-medium text-danger">
            We could not remove the file. Check your connection and try again.
          </p>
        )}

        {stop && (
          <div ref={stopBox}>
            <EligibilityStop explanation={stop.explanation} fieldId={stop.fieldId} />
          </div>
        )}

        {autosave.stale && (
          <div
            role="alert"
            className="flex max-w-prose flex-col items-start gap-3 rounded-md border-2 border-warning bg-warning-soft p-4"
          >
            <h2 className="text-lg font-semibold text-ink">
              Your answers were saved somewhere else
            </h2>
            <p className="text-body text-ink">
              You may have this application open in another window or on another device. We have not
              saved what you typed here.
            </p>
            <p className="text-body text-ink">
              Show the latest saved answers to carry on. What you typed since then is replaced.
            </p>
            <Button
              variant="primary"
              onClick={() => {
                autosave.forget();
                reload();
              }}
            >
              Show the latest saved answers
            </Button>
          </div>
        )}

        <div className="flex flex-col gap-5 border-t border-divider pt-6">
          <div className="flex flex-col items-start gap-1">
            <SaveStatus state={autosave.status} partly={heldBack.length > 0} />
            {autosave.status.status === 'failed' && (
              <Button
                onClick={() => {
                  void autosave.save();
                }}
              >
                Try saving again
              </Button>
            )}
            <HeldAnswers answers={heldBack} />
            <p className="text-sm text-muted">
              We save your answers as you type
              {documents.length > 0 && ', and each file as soon as it uploads'}. You can leave at
              any time.
            </p>
          </div>
          {message && (
            <p role="alert" className="max-w-prose text-body font-medium text-danger">
              {message}
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {stop === null && (
              <Button
                type="submit"
                variant="primary"
                aria-disabled={pending || undefined}
                className="w-full sm:w-auto"
              >
                {next.label}
              </Button>
            )}
            <Button
              aria-disabled={pending || undefined}
              className="w-full sm:w-auto"
              onClick={() => {
                void carryOn(applicationPath(application.id), false);
              }}
            >
              Save and come back later
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
