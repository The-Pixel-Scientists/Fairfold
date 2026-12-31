// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The application as a task list: when it closes, that everything is saved,
// and each part with where it stands. Eligibility comes first, and the other
// sections wait for it.

import { checkEligibility } from '@pixel-scientists/domain/forms';
import { Link, Meter, SaveStatus, TaskList, buttonLook, useParams } from '@pixel-scientists/ui';
import type { Application } from '@pixel-scientists/grants/contracts';
import type { TaskItem } from '@pixel-scientists/ui';

import {
  budgetPath,
  checkPath,
  countriesPath,
  eligibilityPath,
  messagesPath,
  peoplePath,
  refereesPath,
  sectionPath,
} from '../paths.ts';
import { refereesToName } from '../own/Referees.tsx';
import { deadlineOf, hasMoreTime } from './format.ts';
import {
  ELIGIBILITY_SCREEN,
  problemsOf,
  questionsLeft,
  shownIds,
  shownScreens,
  statusOf,
  withFiles,
} from './form.ts';
import { EarlierAnswers } from './EarlierAnswers.tsx';
import { ApplyPage, ApplyScreen, Block, StoppedNotice } from './parts.tsx';
import type { View } from './parts.tsx';
import { ProfileShare } from './ProfileShare.tsx';
import { useApplicationFilesRead } from './reads.ts';
import type { ApplicationWithFiles } from './reads.ts';
import { canChange, loadingApplication, noApplication, notDraft, placeOf } from './views.tsx';

const questionsWord = (count: number) =>
  `${String(count)} ${count === 1 ? 'question' : 'questions'}`;

/** The task list: eligibility first, then the sections, which wait until the applicant can apply. */
function tasksOf({ application, files }: ApplicationWithFiles): TaskItem[] {
  const { definition } = application.form;
  const answers = withFiles(definition, application.answers, files);
  const shown = shownIds(definition, answers);
  const problems = problemsOf(definition, answers, 'submit');
  const eligibility = checkEligibility(definition, answers);

  const sections = shownScreens(definition, answers).map((screen): TaskItem => {
    const first = screen.id === ELIGIBILITY_SCREEN;
    const to = first ? eligibilityPath(application.id) : sectionPath(application.id, screen.id);
    if (!first && eligibility.status !== 'eligible') {
      return {
        label: screen.title,
        status: 'cannot-start',
        hint:
          eligibility.status === 'stopped'
            ? 'You cannot apply with your answers.'
            : 'Check you can apply first.',
      };
    }
    if (first && eligibility.status === 'stopped') {
      return {
        label: screen.title,
        to,
        status: 'in-progress',
        hint: 'Your answer means you cannot apply. You can change it.',
      };
    }
    const status = statusOf(screen, shown, answers, problems);
    const left = questionsLeft(screen, shown, problems);
    return {
      label: screen.title,
      to,
      status,
      ...(status === 'in-progress' && left > 0
        ? { hint: `${questionsWord(left)} to finish.` }
        : {}),
      ...(first && status === 'not-started'
        ? { hint: 'Answer these first, so you know you can apply.' }
        : {}),
    };
  });
  const eligible = eligibility.status === 'eligible';
  return [
    ...sections,
    ...budgetTask(application, eligible),
    ...countriesTask(application, eligible),
    ...refereesTask(application, eligible),
  ];
}

/**
 * The project budget, last in the list, where the round asks for one. It is
 * done once it has a line; one that may be left out says so, and does not
 * hold up the application.
 */
function budgetTask(application: Application, canStart: boolean): TaskItem[] {
  const { request = 'none', lines = 0 } = application.budget ?? {};
  if (request === 'none') return [];
  if (!canStart) {
    return [
      { label: 'Project budget', status: 'cannot-start', hint: 'Check you can apply first.' },
    ];
  }
  return [
    {
      label: 'Project budget',
      to: budgetPath(application.id),
      status: lines > 0 || request === 'optional' ? 'completed' : 'not-started',
      ...(lines === 0 && request === 'optional'
        ? { hint: 'You can leave this out, or add what you plan to spend.' }
        : {}),
      ...(lines === 0 && request === 'required'
        ? { hint: 'Add what you plan to spend, by category and year.' }
        : {}),
    },
  ];
}

/**
 * The countries, after the budget, where the round asks for them. They are
 * done once each list has one; ones that may be left out say so.
 */
function countriesTask(application: Application, canStart: boolean): TaskItem[] {
  const { request = 'none', work = 0, benefit = 0 } = application.countries ?? {};
  if (request === 'none') return [];
  if (!canStart) {
    return [{ label: 'Countries', status: 'cannot-start', hint: 'Check you can apply first.' }];
  }
  const given = work > 0 && benefit > 0;
  return [
    {
      label: 'Countries',
      to: countriesPath(application.id),
      status: given || request === 'optional' ? 'completed' : 'not-started',
      ...(!given && request === 'optional'
        ? { hint: 'You can leave this out, or say where the work happens and who benefits.' }
        : {}),
      ...(!given && request === 'required'
        ? { hint: 'Say where the work happens and which countries benefit.' }
        : {}),
    },
  ];
}

/** The people who can speak for them, last of all, where the round asks for some. */
function refereesTask(application: Application, canStart: boolean): TaskItem[] {
  const { wanted = 0, named = 0 } = application.referees ?? {};
  if (wanted === 0) return [];
  if (!canStart) {
    return [{ label: 'Referees', status: 'cannot-start', hint: 'Check you can apply first.' }];
  }
  return [
    {
      label: 'Referees',
      to: refereesPath(application.id),
      status: named >= wanted ? 'completed' : named === 0 ? 'not-started' : 'in-progress',
      ...(named < wanted ? { hint: refereesToName(wanted, named) } : {}),
    },
  ];
}

function overviewView(loaded: ApplicationWithFiles): View {
  const { application } = loaded;
  if (!canChange(application)) return notDraft(application);
  const items = tasksOf(loaded);
  const completed = items.filter(({ status }) => status === 'completed').length;
  const next = items.find(({ to, status }) => to !== undefined && status !== 'completed');

  return {
    heading: {
      title: 'Your application',
      ...placeOf(application),
      intro: (
        <>
          <p className="[overflow-wrap:anywhere]">
            {application.appliesAs === 'individual'
              ? 'This application is in your own name.'
              : `This application is for ${application.organisation.name}.`}
          </p>
          {application.status === 'changes_requested' && (
            <p className="rounded-md border-2 border-warning bg-warning-soft p-4 text-body text-ink">
              We have sent this application back for you to change. Read our message to see what to
              change, change your answers, then check them and send your changes.{' '}
              <Link to={messagesPath(application.id)} className="font-medium">
                Read our message
              </Link>
            </p>
          )}
          <StoppedNotice application={application} />
          {application.late === true && (
            <p className="rounded-md border-2 border-warning bg-warning-soft p-4 text-body text-ink">
              The deadline has passed. You can still submit, and your application will be marked as
              late.
            </p>
          )}
          {hasMoreTime(application) && (
            <p>You have more time to apply. Your deadline is {deadlineOf(application)}.</p>
          )}
          <p>Do one section at a time. You can leave and come back whenever you like.</p>
        </>
      ),
    },
    body: (
      <>
        <div className="grid gap-x-8 gap-y-5 border-y border-divider py-6 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-muted">
              {hasMoreTime(application) ? 'Your deadline' : 'Applications close'}
            </p>
            <p className="text-xl font-semibold tracking-tight text-ink">
              <time dateTime={application.closesAt ?? application.round.closesAt}>
                {deadlineOf(application)}
              </time>
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-muted">Your answers</p>
            <SaveStatus
              state={{ status: 'saved', at: new Date(application.updatedAt) }}
              className="font-medium"
            />
            <p className="text-sm text-muted">We save as you type, so nothing is lost.</p>
          </div>
        </div>

        <div className="flex flex-col gap-5">
          <Meter
            label="Sections completed"
            value={completed}
            max={items.length}
            valueText={`${String(completed)} of ${String(items.length)}`}
          />
          <div>
            {next?.to === undefined ? (
              <Link to={checkPath(application.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
                Check your answers
              </Link>
            ) : (
              <Link to={next.to} {...buttonLook('primary', 'w-full sm:w-auto')}>
                Continue with {next.label}
              </Link>
            )}
          </div>
        </div>

        <Block title="Sections">
          <TaskList label="Application sections" items={items} />
        </Block>

        <EarlierAnswers application={application} />

        {application.appliesAs !== 'individual' && (
          <Block title="Who is working on this">
            <p className="max-w-prose text-body text-ink [overflow-wrap:anywhere]">
              {application.yourPart?.part === 'colleague'
                ? `You are working on this as a colleague at ${application.organisation.name}.`
                : `Invite colleagues at ${application.organisation.name} to work on this with their own sign-in.`}
            </p>
            <div>
              <Link
                to={peoplePath(application.id)}
                {...buttonLook('secondary', 'w-full sm:w-auto')}
              >
                See who is working on this
              </Link>
            </div>
          </Block>
        )}

        <ProfileShare application={application} />

        <Block title="When you have finished">
          <p className="max-w-prose text-body text-ink">
            You can read all your answers at any time. You can send your application once every
            section is complete.
          </p>
          {next?.to !== undefined && (
            <div>
              <Link to={checkPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
                Check your answers
              </Link>
            </div>
          )}
        </Block>
      </>
    ),
  };
}

function Overview() {
  const { applicationId = '' } = useParams();
  const { read, retry } = useApplicationFilesRead(applicationId);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={loadingApplication}
      missing={noApplication}
      view={overviewView}
    />
  );
}

/** The application's front door: `/applications/:applicationId`. */
export default function ApplicationPage() {
  return (
    <ApplyScreen>
      <Overview />
    </ApplyScreen>
  );
}
