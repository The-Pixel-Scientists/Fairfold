// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a referee answers, for a job (ADR 0095) or a grant (ADR 0117): each
// has its own page, which says what it is for and who reads it. The link's
// key is taken out of the address at once and kept in memory, and nothing
// typed is kept on the device. A link that was used, ran out or was taken
// back all read the same.

import { ProblemError } from '@pixel-scientists/domain/api';
import { momentWords } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  FormField,
  LoadingState,
  Notice,
  PageHeading,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useFragmentToken } from '../auth/useFragmentToken.ts';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { useTenantSlug } from '../tenant.ts';

/** The most one answer can say, in either tool. */
const MAX_ANSWER = 4000;

/** What either tool's page is about. */
export interface Asked {
  readonly organisation: string;
  readonly referee: string;
  readonly linkEndsAt: string;
  readonly timeZone: string;
  readonly questions: readonly string[];
}

/** The key from the referee's link, and the organisation whose page it was opened on. */
export interface RefereeLink {
  readonly key: string;
  readonly openedOn: string;
}

export interface ReferencePageProps<T extends Asked> {
  /** Reads what the key's holder is asked. Give it a name of its own, so it stays the same. */
  read: (link: RefereeLink) => Promise<T>;
  give: (link: RefereeLink, answers: string[]) => Promise<unknown>;
  decline: (link: RefereeLink) => Promise<unknown>;
  /** What someone reads who has written nothing. */
  oneAnswer: string;
  /** Who the reference is about. */
  nameOf: (asked: T) => string;
  /** Why they were asked, after "Hello". */
  why: (asked: T) => ReactNode;
  /** What the project is, in the organisation's own words, where it says. */
  project?: (asked: T) => string;
  /** Who reads it, and what happens to it. */
  readers: (asked: T) => ReactNode;
}

const FAILED = 'We could not load this page. Check that you are online, then try again.';
const LOST =
  'We could not tell whether your reference arrived. Check that you are online, then send it again.';
const big = 'w-full sm:w-auto';

const answerId = (index: number) => `answers-${String(index)}`;

/** The end of the page: it says what happened, and takes the focus. */
function Done({ title, words }: { title: string; words: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <PageColumn>
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl"
      >
        {title}
      </h1>
      <p className="max-w-prose text-lg text-ink">{words}</p>
      <p className="max-w-prose text-body text-muted">You can close this page.</p>
    </PageColumn>
  );
}

/** What a referee has typed, and for which reference. */
interface Typed {
  readonly reference: string;
  readonly answers: readonly string[];
}

/** Keeps what is typed while a newer link to the same reference is opened over the page. */
interface Keeping {
  readonly typed: Typed | null;
  readonly onTyped: (typed: Typed) => void;
}

/** What is asked and about whom, whichever link asks it. */
const referenceOf = (asked: Asked) => JSON.stringify({ ...asked, linkEndsAt: '' });

function Answers<T extends Asked>({
  asked,
  linkKey,
  give,
  decline,
  oneAnswer,
  nameOf,
  why,
  project,
  readers,
  typed,
  onTyped,
}: Omit<ReferencePageProps<T>, 'read'> & { asked: T; linkKey: RefereeLink } & Keeping) {
  const { organisation, referee, questions, linkEndsAt, timeZone } = asked;
  const about = project?.(asked) ?? '';
  const [answers, setAnswers] = useState<readonly string[]>(() =>
    typed?.reference === referenceOf(asked) ? typed.answers : questions.map(() => ''),
  );
  const [done, setDone] = useState<'given' | 'declined' | null>(null);
  const [sure, setSure] = useState(false);
  const [gone, setGone] = useState(false);
  const stopped = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (gone) stopped.current?.focus();
  }, [gone]);
  useLeaveGuard(done === null && answers.some((words) => words !== ''));

  /** What went wrong, in the words of this page rather than of a missing record. */
  const send = async (work: () => Promise<unknown>, then: 'given' | 'declined') => {
    try {
      await work();
      setDone(then);
    } catch (error) {
      if (error instanceof ProblemError && error.status === 404) {
        setGone(true);
        return;
      }
      if (!(error instanceof ProblemError) || error.status >= 500) {
        throw new ProblemError(500, LOST);
      }
      throw error;
    }
  };
  const form = useSubmit(
    questions.map((_, index) => answerId(index)),
    async () => {
      if (answers.every((words) => words.trim() === '')) {
        throw new ProblemError(400, oneAnswer, {
          errors: [{ field: answerId(0), message: oneAnswer }],
        });
      }
      await send(() => give(linkKey, [...answers]), 'given');
    },
  );
  const refusal = useSubmit([], async () => {
    await send(() => decline(linkKey), 'declined');
  });

  if (done === 'given') {
    return (
      <Done
        title="Thank you for your reference"
        words={`It has been sent to ${organisation}. You cannot change it now, and your link has stopped working.`}
      />
    );
  }
  if (done === 'declined') {
    return (
      <Done
        title="Thank you for telling us"
        words={`${organisation} can now see that you cannot give a reference. Your link has stopped working.`}
      />
    );
  }
  return (
    <PageColumn>
      <PageIntro title={`Give a reference for ${nameOf(asked)}`}>
        <p>
          Hello {referee}. {why(asked)}
        </p>
        {about !== '' && (
          <p className="[overflow-wrap:anywhere]">
            {organisation} says this about the project: {about}
          </p>
        )}
        <p>
          Answer what you can by {momentWords(new Date(linkEndsAt), timeZone).day}. Leave a question
          empty if you do not know. You can send your answers once.
        </p>
      </PageIntro>
      <div ref={stopped} role="status" tabIndex={-1} className="max-w-prose empty:hidden">
        {gone && (
          <Notice title="Your link has stopped working">
            Thank you. There is nothing more you need to do. The reference may not be needed any
            more, or you may have sent it already. If you have a newer email from us, open the link
            in that one. What you wrote is still below, so you can copy it first.
          </Notice>
        )}
      </div>
      <section aria-labelledby="who-reads" className="flex max-w-prose flex-col gap-3">
        <h2 id="who-reads" className="text-2xl font-semibold tracking-tight text-ink">
          Who reads what you write
        </h2>
        {readers(asked)}
      </section>
      <form
        noValidate
        aria-label="Your reference"
        onSubmit={form.onSubmit}
        className="flex flex-col gap-6"
      >
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {questions.map((question, index) => (
          <FormField
            key={answerId(index)}
            id={answerId(index)}
            label={question}
            error={form.errorFor(answerId(index))}
          >
            <Textarea
              rows={5}
              readOnly={gone}
              maxLength={MAX_ANSWER}
              value={answers[index] ?? ''}
              onChange={(event) => {
                const { value } = event.currentTarget;
                const next = answers.map((words, at) => (at === index ? value : words));
                setAnswers(next);
                onTyped({ reference: referenceOf(asked), answers: next });
              }}
            />
          </FormField>
        ))}
        {!gone && (
          <div>
            <Button
              type="submit"
              variant="primary"
              className={big}
              aria-disabled={form.pending || undefined}
            >
              Send my reference
            </Button>
          </div>
        )}
      </form>
      <form
        noValidate
        hidden={gone}
        aria-label="If you cannot give a reference"
        onSubmit={refusal.onSubmit}
        className="flex flex-col gap-4 border-t border-divider pt-6 [&[hidden]]:hidden"
      >
        <h2 className="text-2xl font-semibold tracking-tight text-ink">
          If you cannot give a reference
        </h2>
        <ErrorSummary key={refusal.attempt} errors={refusal.errors} />
        <p className="max-w-prose text-body text-ink">
          {sure
            ? `${organisation} will see that you cannot, with no reason. You cannot change your mind on this page afterwards.`
            : 'You do not have to give one, or say why.'}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          {sure ? (
            <>
              <Button
                key="yes"
                type="submit"
                className={big}
                aria-disabled={refusal.pending || undefined}
              >
                Tell them I cannot
              </Button>
              <Button
                key="no"
                className={big}
                onClick={() => {
                  setSure(false);
                }}
              >
                Go back
              </Button>
            </>
          ) : (
            <Button
              key="ask"
              className={big}
              onClick={() => {
                setSure(true);
              }}
            >
              I cannot give a reference
            </Button>
          )}
        </div>
      </form>
    </PageColumn>
  );
}

function NoLink() {
  return (
    <PageColumn>
      <PageIntro title="This link does not work any more">
        <p>
          It may have been used already, or it may have run out. If you reloaded the page, open the
          link in your email again.
        </p>
        <p>
          If you still want to give a reference, get in touch with the organisation that asked for
          it, in the way you usually would. They can send you a new link.
        </p>
      </PageIntro>
    </PageColumn>
  );
}

export function ReferencePage<T extends Asked>(props: ReferencePageProps<T>) {
  const token = useFragmentToken() ?? '';
  const [typed, setTyped] = useState<Typed | null>(null);
  return <Reference key={token} {...props} token={token} typed={typed} onTyped={setTyped} />;
}

function Reference<T extends Asked>({
  read: ask,
  token: key,
  ...page
}: ReferencePageProps<T> & { token: string } & Keeping) {
  const slug = useTenantSlug();
  const linkKey = useMemo(() => ({ key, openedOn: slug }), [key, slug]);
  const readPage = useCallback(() => ask(linkKey), [ask, linkKey]);
  const { read, retry } = useRead(readPage);
  if (read.status === 'ready') return <Answers {...page} asked={read.data} linkKey={linkKey} />;
  if (read.status === 'failed' && read.missing) return <NoLink />;
  return (
    <PageColumn>
      <PageHeading className="text-3xl sm:text-4xl">Give a reference</PageHeading>
      {read.status === 'loading' ? (
        <LoadingState label="Loading what you are asked" />
      ) : (
        <>
          <p className="text-lg text-ink">{read.limited ?? FAILED}</p>
          <div>
            <Button variant="primary" className={big} onClick={retry}>
              Try again
            </Button>
          </div>
        </>
      )}
    </PageColumn>
  );
}
