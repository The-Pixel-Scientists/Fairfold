// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Check your answers: every section read back with a way to change it, and
// each missing or wrong answer listed with a link to it. "Submit application"
// is offered only when nothing is missing. The server checks again on submit.

import { ProblemError } from '@pixel-scientists/domain/api';
import { checkEligibility, visibleFields } from '@pixel-scientists/domain/forms';
import {
  countryMessages,
  financeMessages,
  referenceMessages,
  resubmitApplication,
  submitApplication,
} from '@pixel-scientists/grants/contracts';
import type { Application } from '@pixel-scientists/grants/contracts';
import {
  AnswerView,
  Button,
  Link,
  buttonLook,
  labelledProblem,
  useNavigate,
  useParams,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { useFunderName } from '../funder.tsx';
import {
  applicationPath,
  budgetPath,
  countriesPath,
  eligibilityPath,
  fromCheck,
  refereesPath,
  sectionPath,
  submittedPath,
} from '../paths.ts';
import { downloadHref } from './files.ts';
import { deadlineOf } from './format.ts';
import {
  ELIGIBILITY_SCREEN,
  problemsOf,
  questionsOn,
  shownIds,
  shownScreens,
  toFix,
  withFiles,
} from './form.ts';
import type { Screen as QuestionScreen } from './form.ts';
import { helpers } from './helpers.ts';
import { ApplyPage, ApplyScreen, Block, StoppedNotice } from './parts.tsx';
import type { View } from './parts.tsx';
import { useApplicationFilesRead } from './reads.ts';
import type { ApplicationWithFiles } from './reads.ts';
import { canChange, loadingApplication, noApplication, notDraft, placeOf } from './views.tsx';

const screenPath = (application: Application, screen: QuestionScreen): string =>
  screen.id === ELIGIBILITY_SCREEN
    ? eligibilityPath(application.id)
    : sectionPath(application.id, screen.id);

const { budgetRequired } = financeMessages;

/** After what was not added, where the round lets it be left out, as the list of sections says. */
const leftOut = ' You can leave this out.';

const countryCount = (count: number): string =>
  `${String(count)} ${count === 1 ? 'country' : 'countries'}`;

interface Refusal {
  detail: string;
  reasons: string[];
  stale: boolean;
}

/** Why the API refused to take the application, in its words. */
function refusalOf(error: unknown): Refusal {
  if (error instanceof ProblemError && error.status === 409) {
    return {
      detail: 'Your answers were saved somewhere else since you opened this page.',
      reasons: [],
      stale: true,
    };
  }
  if (error instanceof ProblemError && error.status >= 400 && error.status < 500) {
    return {
      detail: error.detail,
      reasons: error.errors.map(({ message }) => message),
      stale: false,
    };
  }
  return {
    detail: 'We could not send your application. Check your connection and try again.',
    reasons: [],
    stale: false,
  };
}

function Answers({ application, files, reload }: ApplicationWithFiles & { reload: () => void }) {
  const navigate = useNavigate();
  const funder = useFunderName();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const { definition } = application.form;
  const answers = withFiles(definition, application.answers, files);
  const screens = shownScreens(definition, answers);
  const shown = shownIds(definition, answers);
  const eligibility = checkEligibility(definition, answers);
  const fixes = toFix(screens, problemsOf(definition, answers, 'submit')).map((fix) => ({
    to: `${fromCheck(screenPath(application, fix.screen))}#${fix.controlId}`,
    text: labelledProblem(fix.label, fix.message),
  }));
  if (eligibility.status === 'stopped') {
    fixes.unshift({
      to: `${eligibilityPath(application.id)}#${eligibility.fieldId}`,
      text: `Check you can apply: ${eligibility.explanation}`,
    });
  }
  const budget = application.budget ?? { request: 'none' as const, lines: 0 };
  if (budget.request === 'required' && budget.lines === 0) {
    fixes.push({ to: budgetPath(application.id), text: `Project budget: ${budgetRequired}` });
  }
  const countries = application.countries ?? { request: 'none' as const, work: 0, benefit: 0 };
  if (countries.request === 'required' && (countries.work === 0 || countries.benefit === 0)) {
    fixes.push({
      to: countriesPath(application.id),
      text: `Countries: ${countryMessages.required}`,
    });
  }
  const referees = application.referees ?? { wanted: 0, named: 0 };
  /** Sent back for changes: the budget, countries and referees stay as sent, and sending sends the changes. */
  const revising = application.status === 'changes_requested';
  if (!revising && referees.named < referees.wanted) {
    fixes.push({
      to: refereesPath(application.id),
      text: `Referees: ${referenceMessages.required}`,
    });
  }
  const { stopped } = application;
  const complete = stopped === undefined && fixes.length === 0 && eligibility.status === 'eligible';

  async function submit() {
    if (pending) return;
    setPending(true);
    setRefusal(null);
    try {
      await callApi(revising ? resubmitApplication : submitApplication, {
        params: { applicationId: application.id },
        body: { basedOn: application.answersVersion },
      });
      navigate(submittedPath(application.id));
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <StoppedNotice application={application} />
      {fixes.length > 0 && (
        <section
          aria-labelledby="to-fix"
          className="flex max-w-prose flex-col gap-3 rounded-md border-2 border-warning bg-warning-soft p-4"
        >
          <h2 id="to-fix" className="text-lg font-semibold text-ink">
            Before you can send your application
          </h2>
          <ul role="list" className="flex list-disc flex-col gap-1 pl-5">
            {fixes.map(({ to, text }) => (
              <li key={`${to}:${text}`} className="text-body text-ink">
                <Link to={to} className="inline-flex min-h-target items-center font-medium">
                  {text}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-col gap-10">
        {screens
          .filter((screen) => questionsOn(screen, shown).length > 0)
          .map((screen) => (
            <div key={screen.id} className="flex flex-col gap-2">
              <AnswerView
                sections={[screen]}
                visible={visibleFields(definition, answers)}
                answers={answers}
                helpers={helpers}
                files={files}
                hrefFor={(id) => downloadHref(application.id, id)}
                headingLevel="h2"
              />
              <div>
                <Link
                  to={fromCheck(screenPath(application, screen))}
                  className="inline-flex min-h-target items-center"
                >
                  Change <span className="sr-only">{screen.title}</span>
                </Link>
              </div>
            </div>
          ))}
      </div>

      {budget.request !== 'none' && !revising && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold tracking-tight text-ink">Project budget</h2>
          <p className="max-w-prose text-body text-ink">
            {budget.lines === 0
              ? `You have not added a budget.${budget.request === 'optional' ? leftOut : ''}`
              : `Your budget has ${String(budget.lines)} ${budget.lines === 1 ? 'line' : 'lines'}.`}
          </p>
          <div>
            <Link to={budgetPath(application.id)} className="inline-flex min-h-target items-center">
              {budget.lines === 0 ? 'Add' : 'Change'}{' '}
              <span className="sr-only">project budget</span>
            </Link>
          </div>
        </div>
      )}

      {countries.request !== 'none' && !revising && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold tracking-tight text-ink">Countries</h2>
          <p className="max-w-prose text-body text-ink">
            {countries.work + countries.benefit === 0
              ? `You have not added any countries.${countries.request === 'optional' ? leftOut : ''}`
              : `Where the work happens: ${countryCount(countries.work)}. Who benefits: ${countryCount(countries.benefit)}.`}
          </p>
          <div>
            <Link
              to={countriesPath(application.id)}
              className="inline-flex min-h-target items-center"
            >
              {countries.work + countries.benefit === 0 ? 'Add' : 'Change'}{' '}
              <span className="sr-only">countries</span>
            </Link>
          </div>
        </div>
      )}

      {referees.wanted > 0 && !revising && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold tracking-tight text-ink">Referees</h2>
          <p className="max-w-prose text-body text-ink">
            {referees.named === 0
              ? 'You have not named anyone.'
              : `You have named ${String(referees.named)} of ${String(referees.wanted)}.`}
          </p>
          <div>
            <Link
              to={refereesPath(application.id)}
              className="inline-flex min-h-target items-center"
            >
              {referees.named === 0 ? 'Add' : 'Change'} <span className="sr-only">referees</span>
            </Link>
          </div>
        </div>
      )}

      <Block
        title={revising ? 'Send your changes' : 'Submit your application'}
        className="border-t border-divider pt-8"
      >
        {complete ? (
          <>
            <p className="max-w-prose text-body text-ink">
              When you submit, we send your application to {funder ?? 'the funder'}. You cannot
              change it after that. You can still withdraw it.
            </p>
            {application.late === true && !revising && (
              <p className="max-w-prose text-body font-medium text-ink">
                The deadline has passed. You can still submit, and your application will be marked
                as late.
              </p>
            )}
            {refusal && (
              <div role="alert" className="flex max-w-prose flex-col items-start gap-2">
                <p className="text-body font-medium text-danger">{refusal.detail}</p>
                {refusal.reasons.length > 0 && (
                  <ul role="list" className="list-disc pl-5 text-body text-danger">
                    {refusal.reasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                )}
                {refusal.stale ? (
                  <Button onClick={reload}>Show the latest answers</Button>
                ) : (
                  <p className="text-body text-ink">Your answers are saved.</p>
                )}
              </div>
            )}
            {application.yourPart?.maySubmit === false && (
              <p className="max-w-prose text-body text-ink">
                Only the applicant, or a colleague they let submit, can send it. Tell them it is
                ready.
              </p>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {application.yourPart?.maySubmit !== false && (
                <Button
                  variant="primary"
                  aria-disabled={pending || undefined}
                  className="w-full sm:w-auto"
                  onClick={() => {
                    void submit();
                  }}
                >
                  {pending ? 'Sending…' : revising ? 'Send your changes' : 'Submit application'}
                </Button>
              )}
              <Link
                to={applicationPath(application.id)}
                {...buttonLook('secondary', 'w-full sm:w-auto')}
              >
                Back to your application
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="max-w-prose text-body text-ink">
              {stopped === undefined
                ? 'You can send your application once everything above is done.'
                : 'You cannot submit this application at the moment.'}
            </p>
            <div>
              <Link
                to={applicationPath(application.id)}
                {...buttonLook('secondary', 'w-full sm:w-auto')}
              >
                Back to your application
              </Link>
            </div>
          </>
        )}
      </Block>
    </>
  );
}

function checkView({ application, files }: ApplicationWithFiles, reload: () => void): View {
  if (!canChange(application)) return notDraft(application);
  return {
    heading: {
      title: 'Check your answers',
      ...placeOf(application, 'Check your answers'),
      intro: (
        <>
          <p>
            Read through your answers before you send them. You can change anything. We have saved
            every answer, so you will not lose them.
          </p>
          <p>
            Your deadline {application.late === true ? 'was' : 'is'} {deadlineOf(application)}.
          </p>
        </>
      ),
    },
    body: <Answers application={application} files={files} reload={reload} />,
  };
}

function Check() {
  const { applicationId = '' } = useParams();
  const { read, retry } = useApplicationFilesRead(applicationId);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={loadingApplication}
      missing={noApplication}
      view={(loaded) => checkView(loaded, retry)}
    />
  );
}

/** Every answer, and what is missing, before sending: `/applications/:applicationId/check`. */
export default function CheckPage() {
  return (
    <ApplyScreen>
      <Check />
    </ApplyScreen>
  );
}
