// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring, asked once an application is sent (ADR 0032). Every
// question is optional and the whole step can be skipped. The answers are
// special category data: they live in this component only, never in storage,
// an address, a page title or a draft, and are gone if the person leaves
// before sending them. The tool whose application it is says how to send
// them, how to withdraw them, and what they have no effect on.

import { ProblemError } from '@pixel-scientists/domain/api';
import { answersSchema, visibleFields } from '@pixel-scientists/domain/forms';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { monitoringMessages, preferNotToSay } from '@pixel-scientists/grants/contracts';
import {
  AnswerView,
  Button,
  Checkbox,
  ErrorSummary,
  FormSection,
  Link,
  buttonClassName,
  useLeaveGuard,
} from '@pixel-scientists/ui';
import type { BreadcrumbItem } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { helpers } from '../apply/helpers.ts';
import { PageIntro } from '../PageColumn.tsx';

/** The answers as the API takes them. */
export type SentAnswers = ReturnType<typeof answersSchema.parse>;

/** Answers already sent, with the questions they answer. */
export interface MonitoringAnswers {
  definition: FormDefinition;
  answers: Answers;
  /** When they agreed to their answers being used, in words. */
  agreedAt: string;
}

export interface MonitoringProps {
  definition: FormDefinition;
  privacyNoticeVersion: string;
  /** Until when they can be answered, as in "until 5 pm on 3 March 2027". */
  until: string;
  /** Why the questions are asked, once the application is sent. */
  why: string;
  /** What the answers are used for, who never sees them, and what they have no effect on. */
  promises: readonly string[];
  /** Who to ask when the questions cannot be shown, such as "the funder". */
  contact: string;
  response: MonitoringAnswers | null;
  /** The application's own page. */
  back: string;
  crumbs: (page?: string) => readonly BreadcrumbItem[];
  send: (answers: SentAnswers, consent: boolean) => Promise<MonitoringAnswers | null>;
  withdraw: () => Promise<unknown>;
}

/** Every question must offer "Prefer not to say". If one does not, the questions are not shown. */
function offersPreferNotToSay(definition: FormDefinition): boolean {
  return definition.sections.every((section) =>
    section.fields.every(
      (field) =>
        field.type === 'content' ||
        ('options' in field && field.options.some(({ value }) => value === preferNotToSay.value)),
    ),
  );
}

function Skip({ back }: Pick<MonitoringProps, 'back'>) {
  return (
    <Link to={back} className={buttonClassName('secondary', 'w-full sm:w-auto')}>
      Skip these questions
    </Link>
  );
}

/** True of every tool's questions, before what is true of this one's. */
const optional = 'You do not have to answer. Every question has a "Prefer not to say" option.';
const unsaved =
  'We do not save anything until you send your answers. If you leave this page first, they are thrown away.';

function Explanation({
  promises,
  until,
  privacyNoticeVersion,
}: Pick<MonitoringProps, 'promises' | 'until' | 'privacyNoticeVersion'>) {
  return (
    <>
      <ul
        role="list"
        className="flex max-w-prose list-disc flex-col gap-3 pl-6 text-body text-ink marker:text-muted"
      >
        {[optional, ...promises, unsaved].map((text) => (
          <li key={text} className="pl-1">
            {text}
          </li>
        ))}
      </ul>
      <p className="max-w-prose text-body text-ink">
        You can answer {until}. This is privacy notice version {privacyNoticeVersion}.
      </p>
    </>
  );
}

interface AnsweredProps extends Pick<MonitoringProps, 'back' | 'crumbs' | 'withdraw'> {
  response: MonitoringAnswers;
  notice: string | null;
  onWithdrawn: () => void;
}

function Answered({ back, crumbs, withdraw, response, notice, onWithdrawn }: AnsweredProps) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      await withdraw();
      onWithdrawn();
    } catch {
      setProblem('We could not delete your answers. Check your connection and try again.');
      setPending(false);
    }
  }

  return (
    <>
      <PageIntro title="Your monitoring answers" breadcrumbs={crumbs('Equality monitoring')}>
        {notice !== null && <p role="status">{notice}</p>}
        <p>
          You agreed to these answers being used on {response.agreedAt}. If you withdraw them, we
          delete them. Your application does not change.
        </p>
      </PageIntro>
      <AnswerView
        sections={response.definition.sections}
        visible={visibleFields(response.definition, response.answers)}
        answers={response.answers}
        helpers={helpers}
        headingLevel="h2"
      />
      {problem !== null && (
        <p role="alert" className="max-w-prose text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          variant="primary"
          aria-disabled={pending || undefined}
          className="w-full sm:w-auto"
          onClick={() => {
            void remove();
          }}
        >
          Withdraw my answers
        </Button>
        <Link to={back} className={buttonClassName('secondary', 'w-full sm:w-auto')}>
          Back to your application
        </Link>
      </div>
    </>
  );
}

function Withdrawn({ back, crumbs }: Pick<MonitoringProps, 'back' | 'crumbs'>) {
  return (
    <>
      <PageIntro title="Your answers are deleted" breadcrumbs={crumbs()}>
        <p role="status">
          We have deleted your monitoring answers. Your application has not changed.
        </p>
      </PageIntro>
      <div>
        <Link to={back} className={buttonClassName('primary', 'w-full sm:w-auto')}>
          Back to your application
        </Link>
      </div>
    </>
  );
}

function Questions({
  onSent,
  ...props
}: MonitoringProps & { onSent: (response: MonitoringAnswers | null) => void }) {
  const { definition, privacyNoticeVersion, back } = props;
  const [step, setStep] = useState<'intro' | 'questions'>('intro');
  const [answers, setAnswers] = useState<Answers>({});
  const [consent, setConsent] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [step]);
  useLeaveGuard(
    step === 'questions' && (consent || Object.keys(answers).length > 0),
    'Your answers are not saved. If you leave this page, they are thrown away.',
  );

  const crumb = props.crumbs('Equality monitoring');

  if (!offersPreferNotToSay(definition)) {
    return (
      <PageIntro title="Equality monitoring" breadcrumbs={crumb}>
        <p>
          We cannot show these questions at the moment. Contact {props.contact} if you would like to
          answer them.
        </p>
        <div>
          <Skip back={back} />
        </div>
      </PageIntro>
    );
  }

  if (step === 'intro') {
    return (
      <>
        <PageIntro title="Equality monitoring" breadcrumbs={crumb}>
          <p>{props.why}</p>
        </PageIntro>
        <Explanation {...props} />
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() => {
              setStep('questions');
            }}
          >
            Answer monitoring questions
          </Button>
          <Skip back={back} />
        </div>
      </>
    );
  }

  async function send() {
    if (pending) return;
    setAttempt((count) => count + 1);
    setProblem(null);
    if (!consent) return;
    setPending(true);
    try {
      onSent(await props.send(answersSchema.parse(answers), consent));
    } catch (error) {
      setProblem(
        error instanceof ProblemError && error.status >= 400 && error.status < 500
          ? error.detail
          : 'We could not send your answers. Check your connection and try again.',
      );
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      className="flex flex-col gap-10"
    >
      <PageIntro title="Equality monitoring questions" breadcrumbs={crumb}>
        <p>All of these are optional. We do not save them until you send them.</p>
      </PageIntro>
      {definition.sections.map((section) => (
        <FormSection
          key={section.id}
          section={section}
          visible={visibleFields(definition, answers)}
          answers={answers}
          helpers={helpers}
          headingLevel="h2"
          onChange={(fieldId, value) => {
            setAnswers((current) => {
              const rest = Object.fromEntries(
                Object.entries(current).filter(([id]) => id !== fieldId),
              );
              return value === null ? rest : { ...rest, [fieldId]: value };
            });
          }}
        />
      ))}
      <div className="flex max-w-prose flex-col gap-3 border-t border-divider pt-6">
        {attempt > 0 && !consent && (
          <ErrorSummary
            key={attempt}
            errors={[{ fieldId: 'monitoring-consent', message: monitoringMessages.consent }]}
          />
        )}
        <Checkbox
          id="monitoring-consent"
          label={`I agree to my answers being used for equality monitoring, as privacy notice version ${privacyNoticeVersion} says.`}
          checked={consent}
          onCheckedChange={setConsent}
          className="justify-start text-left"
        />
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            type="submit"
            variant="primary"
            aria-disabled={pending || undefined}
            className="w-full sm:w-auto"
          >
            Send my answers
          </Button>
          <Skip back={back} />
        </div>
      </div>
    </form>
  );
}

/** The optional step, from its first screen to the answers given or withdrawn. */
export function MonitoringFlow(props: MonitoringProps) {
  const [response, setResponse] = useState(props.response);
  const [state, setState] = useState<'answering' | 'sent' | 'withdrawn'>('answering');

  // The button that was pressed is gone after sending or withdrawing, so the new heading takes focus.
  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [state]);

  if (state === 'withdrawn') return <Withdrawn back={props.back} crumbs={props.crumbs} />;
  if (response !== null) {
    return (
      <Answered
        {...props}
        response={response}
        notice={state === 'sent' ? 'Thank you. We have your answers.' : null}
        onWithdrawn={() => {
          setResponse(null);
          setState('withdrawn');
        }}
      />
    );
  }
  return (
    <Questions
      {...props}
      onSent={(sent) => {
        setResponse(sent);
        setState('sent');
      }}
    />
  );
}
