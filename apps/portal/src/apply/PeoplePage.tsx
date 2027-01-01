// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who works on an application (#242): its applicant and the colleagues they
// invited, each with whether they may submit for the organisation. The
// applicant invites a colleague by email, changes what they may do, takes
// an invitation back or removes someone, and may hand the application to a
// colleague. A colleague may ask the funder to make them the applicant, for
// when the applicant is away or has left, or leave. Only an organisation's
// application has colleagues.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  askToTakeOver,
  changeColleague,
  colleagueStates,
  getApplication,
  getApplicationColleagues,
  handOverApplication,
  inviteColleague,
  MAX_COLLEAGUES,
  removeColleague,
  withdrawTakeOver,
} from '@pixel-scientists/grants/contracts';
import type {
  Application,
  ApplicationColleagues,
  Colleague,
} from '@pixel-scientists/grants/contracts';
import {
  Button,
  Checkbox,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Tag,
  buttonLook,
  useNavigate,
  useParams,
} from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { APPLICATIONS_PATH, applicationPath } from '../paths.ts';
import { dateOf } from './format.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, noApplication, placeOf } from './views.tsx';

const TITLE = 'Who is working on this';

interface Loaded {
  application: Application;
  people: ApplicationColleagues;
}

const notSent = 'That was not sent. Check your connection and try again.';

const problemOf = (error: unknown) =>
  error instanceof ProblemError && error.status >= 400 && error.status < 500
    ? error.detail
    : notSent;

/** Runs one change, one at a time, and keeps what went wrong to show. */
function useChange(onDone: (people: ApplicationColleagues, notice: string) => void) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (change: () => Promise<ApplicationColleagues>, notice: string) => {
    if (pending) return false;
    setPending(true);
    setProblem(null);
    try {
      onDone(await change(), notice);
      return true;
    } catch (error) {
      setProblem(problemOf(error));
      return false;
    } finally {
      setPending(false);
    }
  };
  return { pending, problem, setProblem, run };
}

function Invite({
  applicationId,
  onDone,
}: {
  applicationId: string;
  onDone: (people: ApplicationColleagues, notice: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [maySubmit, setMaySubmit] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { pending, problem, setProblem, run } = useChange(onDone);

  async function invite() {
    if (email.trim() === '') {
      setProblem('Enter their email address.');
      setAttempt((count) => count + 1);
      return;
    }
    const sent = await run(
      () =>
        callApi(inviteColleague, {
          params: { applicationId },
          body: { email: email.trim(), maySubmit },
        }),
      `We have invited ${email.trim()}. They can accept once they sign in with that address.`,
    );
    if (sent) {
      setEmail('');
      setMaySubmit(false);
    } else {
      setAttempt((count) => count + 1);
    }
  }

  return (
    <form
      noValidate
      className="flex max-w-prose flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void invite();
      }}
    >
      <ErrorSummary
        key={attempt}
        errors={problem === null ? [] : [{ fieldId: 'colleague-email', message: problem }]}
      />
      <FormField
        id="colleague-email"
        label="Their email address"
        hint="We email them a link. They sign in, or create an account, with this address to accept."
        error={problem ?? undefined}
      >
        <Input
          type="email"
          autoComplete="off"
          spellCheck={false}
          value={email}
          onChange={(event) => {
            setEmail(event.currentTarget.value);
          }}
        />
      </FormField>
      <Checkbox
        label="They can also submit, withdraw and accept for the organisation"
        checked={maySubmit}
        onCheckedChange={setMaySubmit}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {pending ? 'Sending…' : 'Send the invitation'}
        </Button>
      </div>
    </form>
  );
}

/** A dialog that asks once before a change that cannot be taken back from this page. */
function Confirm({
  label,
  title,
  description,
  action,
  danger = false,
  onConfirm,
}: {
  label: ReactNode;
  title: string;
  description: ReactNode;
  action: string;
  danger?: boolean;
  onConfirm: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <>
      <Button
        className="w-full sm:w-auto"
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
        title={title}
        description={description}
        actions={
          <>
            <Button
              variant={danger ? 'danger' : 'primary'}
              aria-disabled={pending || undefined}
              onClick={() => {
                if (pending) return;
                setPending(true);
                void onConfirm().then((done) => {
                  setPending(false);
                  if (done) setOpen(false);
                });
              }}
            >
              {action}
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
          </>
        }
      />
    </>
  );
}

function Person({
  colleague,
  applicationId,
  applicant,
  onDone,
}: {
  colleague: Colleague;
  applicationId: string;
  applicant: boolean;
  onDone: (people: ApplicationColleagues, notice: string) => void;
}) {
  const navigate = useNavigate();
  const { problem, run } = useChange(onDone);
  const who = colleague.name ?? colleague.email ?? 'This colleague';
  const params = { applicationId, colleagueId: colleague.id };
  const working = colleague.state === 'working';
  /** Lets them submit, or stops them. If that was changed elsewhere, the list is read again to show it. */
  async function setMaySubmit(maySubmit: boolean) {
    try {
      return await callApi(
        changeColleague,
        { params, body: { maySubmit } },
        colleague.updatedAt === undefined ? {} : { openedAt: colleague.updatedAt },
      );
    } catch (error) {
      if (hasChanged(error)) {
        const now = await callApi(getApplicationColleagues, { params: { applicationId } });
        onDone(now, '');
      }
      throw error;
    }
  }
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink [overflow-wrap:anywhere]">
            {colleague.you ? `${who} (you)` : who}
          </span>
          <span className="block text-sm text-muted">
            {working && colleague.acceptedAt !== null
              ? `Working on it since ${dateOf(colleague.acceptedAt)}. `
              : `Invited ${dateOf(colleague.invitedAt)}. `}
            {colleague.maySubmit
              ? 'Can submit for the organisation.'
              : 'Can read and change answers, and send messages.'}
          </span>
        </span>
        <Tag tone={working ? 'success' : 'neutral'}>{colleagueStates[colleague.state]}</Tag>
      </div>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {applicant && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            className="w-full sm:w-auto"
            onClick={() =>
              void run(
                () => setMaySubmit(!colleague.maySubmit),
                colleague.maySubmit
                  ? `${who} can no longer submit for the organisation.`
                  : `${who} can now submit for the organisation.`,
              )
            }
          >
            {colleague.maySubmit ? 'Stop them submitting' : 'Let them submit'}
            <span className="sr-only"> ({who})</span>
          </Button>
          {working && (
            <Confirm
              label={
                <>
                  Hand over the application<span className="sr-only"> to {who}</span>
                </>
              }
              title={`Hand this application to ${who}?`}
              description={
                <p>
                  {who} becomes the applicant: they invite and remove colleagues from now on. You
                  stay on as a colleague who can submit for the organisation.
                </p>
              }
              action="Hand it over"
              onConfirm={() =>
                run(
                  () =>
                    callApi(handOverApplication, {
                      params: { applicationId },
                      body: { colleagueId: colleague.id },
                    }),
                  `${who} is now the applicant.`,
                )
              }
            />
          )}
          <Confirm
            label={
              <>
                {working ? 'Remove' : 'Take back the invitation'}
                <span className="sr-only"> ({who})</span>
              </>
            }
            title={working ? `Remove ${who}?` : 'Take back this invitation?'}
            description={
              <p>
                {working
                  ? `${who} will no longer see or change this application. You can invite them again later.`
                  : `${who} will not be able to accept it. You can invite them again later.`}
              </p>
            }
            action={working ? 'Remove them' : 'Take it back'}
            danger
            onConfirm={() =>
              run(
                () => callApi(removeColleague, { params }),
                working ? `${who} is no longer on this application.` : 'Invitation taken back.',
              )
            }
          />
        </div>
      )}
      {colleague.you && (
        <div>
          <Confirm
            label="Leave this application"
            title="Leave this application?"
            description={
              <p>You will no longer see or change it. The applicant can invite you again later.</p>
            }
            action="Leave it"
            danger
            onConfirm={async () => {
              const left = await run(
                () => callApi(removeColleague, { params }),
                'You have left the application.',
              );
              if (left) navigate(APPLICATIONS_PATH);
              return left;
            }}
          />
        </div>
      )}
    </li>
  );
}

function TakeOver({
  people,
  applicationId,
  onDone,
}: {
  people: ApplicationColleagues;
  applicationId: string;
  onDone: (people: ApplicationColleagues, notice: string) => void;
}) {
  const { pending, problem, run } = useChange(onDone);
  const params = { applicationId };
  const { handover } = people;
  return (
    <Block title="Taking over the application">
      {handover === null ? (
        <p className="max-w-prose text-body text-ink">
          If the applicant is away or has left the organisation, you can ask the funder to make you
          the applicant. They will check with your organisation first.
        </p>
      ) : (
        <p className="max-w-prose text-body text-ink">
          {handover.byYou
            ? `You asked the funder on ${dateOf(handover.requestedAt)} to make you the applicant. They will let you know.`
            : `${handover.by ?? 'A colleague'} asked the funder on ${dateOf(handover.requestedAt)} to make them the applicant.`}
        </p>
      )}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {handover === null && (
        <div>
          <Button
            aria-disabled={pending || undefined}
            className="w-full sm:w-auto"
            onClick={() =>
              void run(
                () => callApi(askToTakeOver, { params }),
                'We have asked the funder to make you the applicant.',
              )
            }
          >
            Ask to become the applicant
          </Button>
        </div>
      )}
      {handover?.byYou === true && (
        <div>
          <Button
            aria-disabled={pending || undefined}
            className="w-full sm:w-auto"
            onClick={() =>
              void run(() => callApi(withdrawTakeOver, { params }), 'You have withdrawn your ask.')
            }
          >
            Withdraw your ask
          </Button>
        </div>
      )}
    </Block>
  );
}

function People({ application, people: first }: Loaded) {
  const [people, setPeople] = useState(first);
  const [notice, setNotice] = useState('');
  const onDone = (next: ApplicationColleagues, words: string) => {
    setPeople(next);
    setNotice(words);
  };
  const applicant = people.you.part === 'applicant';
  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      <Block title="Applicant">
        <p className="text-body text-ink">
          {people.applicant.you
            ? 'You are the applicant. You speak for the organisation, and you decide who else works on this.'
            : `${people.applicant.name ?? 'The person who started it'} is the applicant.`}
        </p>
      </Block>
      <Block title="Colleagues">
        {people.colleagues.length === 0 ? (
          <p className="max-w-prose text-body text-ink">No one else is working on this yet.</p>
        ) : (
          <ul role="list" aria-label="Colleagues" className="flex flex-col divide-y divide-divider">
            {people.colleagues.map((colleague) => (
              <Person
                key={colleague.id}
                colleague={colleague}
                applicationId={application.id}
                applicant={applicant}
                onDone={onDone}
              />
            ))}
          </ul>
        )}
      </Block>
      {applicant && people.open && people.colleagues.length < MAX_COLLEAGUES && (
        <Block title="Invite a colleague">
          <p className="max-w-prose text-body text-ink [overflow-wrap:anywhere]">
            Invite someone at {application.organisation.name} to work on this with their own
            sign-in. Only you, and anyone you let submit, can send it to the funder.
          </p>
          <Invite applicationId={application.id} onDone={onDone} />
        </Block>
      )}
      {!applicant && people.open && (
        <TakeOver people={people} applicationId={application.id} onDone={onDone} />
      )}
      <div>
        <Link to={applicationPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Back to your application
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: TITLE,
      ...placeOf(loaded.application, TITLE),
      intro:
        loaded.application.appliesAs === 'individual' ? (
          <p>This application is in your own name, so only you can work on it.</p>
        ) : (
          <p className="[overflow-wrap:anywhere]">
            The people at {loaded.application.organisation.name} working on this application.
          </p>
        ),
    },
    body: <People {...loaded} />,
  };
}

function Page() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, people] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicationColleagues, { params }),
    ]);
    return { application, people };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: TITLE }}
      missing={noApplication}
      view={view}
    />
  );
}

/** Who works on an application: `/applications/:applicationId/people`. */
export default function PeoplePage() {
  return (
    <ApplyScreen>
      <Page />
    </ApplyScreen>
  );
}
