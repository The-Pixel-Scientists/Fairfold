// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The voting page: `/votes/:voteId` on the funder's address (ADR 0068). A
// voter comes with a link from an email, or types a printed code. They
// choose, check what they chose, and cast it once. Nothing is kept on the
// device, so the next person can vote straight after.

import {
  castBallot,
  checkVoter,
  getPublicVote,
  signUpToVote,
} from '@pixel-scientists/grants/contracts';
import type { PublicVote } from '@pixel-scientists/grants/contracts';
import { ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  LoadingState,
  NotFoundPage,
  PageHeading,
  useParams,
  useRecordTitle,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../api.ts';
import { ukMoment } from '../browse/format.ts';
import { clearFragment } from '../auth/useFragmentToken.ts';
import { PageColumn } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { useTenantSlug } from '../tenant.ts';
import { Ballot, BALLOT_ID } from './Ballot.tsx';
import { askOf, money, problemWith } from './choices.ts';
import { Results } from './Results.tsx';

const ANONYMOUS = { anonymous: true } as const;
const FAILED = 'We could not load this page. Check that you are online, then try again.';
const LOST =
  'We could not tell whether your vote arrived. Check that you are online, then cast it again. If the first one did arrive, we will say so, and it counts once.';

function keyInAddress(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1)).slice(0, 100);
  } catch {
    return '';
  }
}

/**
 * The key a link or a scanned code carries after its `#`, which no browser
 * sends to a server. It is taken out of the address at once, so it cannot be
 * copied, bookmarked or found by the next person pressing Back.
 */
function useFragmentKey(): string {
  const [key, setKey] = useState(keyInAddress);
  useEffect(() => {
    if (window.location.hash !== '') clearFragment();
    // Another link opened in this tab changes only the part after the `#`, and loads nothing.
    const onHashChange = () => {
      const opened = keyInAddress();
      // A link to somewhere on this page has one too, and it is no key.
      if (opened === '' || document.getElementById(opened) !== null) return;
      setKey(opened);
      clearFragment();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);
  return key;
}

/** A step's heading, which takes the focus when the step changes. */
function Step({ heading, children }: { heading: string; children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, [heading]);
  return (
    <section className="flex flex-col gap-5">
      <h2 ref={title} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink">
        {heading}
      </h2>
      {children}
    </section>
  );
}

const big = 'w-full sm:w-auto';

function CodeForm({ onKey }: { onKey: (key: string) => Promise<void> }) {
  const [code, setCode] = useState('');
  const form = useSubmit(['code'], async () => {
    if (code.trim() === '') {
      throw new ProblemError(400, 'Enter your code.', {
        errors: [{ field: 'code', message: 'Enter your code.' }],
      });
    }
    await onKey(code.trim());
  });
  return (
    <form
      noValidate
      aria-label="Vote with a code"
      onSubmit={form.onSubmit}
      className="flex flex-col gap-4"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="code"
        label="Your voting code"
        hint="The 12 letters and numbers on your slip. Capitals and dashes do not matter."
        error={form.errorFor('code')}
      >
        <Input
          value={code}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="max-w-xs font-mono"
          onChange={(event) => {
            setCode(event.currentTarget.value);
          }}
        />
      </FormField>
      <div>
        <Button
          type="submit"
          variant="primary"
          className={big}
          aria-disabled={form.pending || undefined}
        >
          Continue
        </Button>
      </div>
    </form>
  );
}

/** Asks for a link by email. It answers the same whoever asks, so it never says who is on the list. */
function LinkForm({ vote, voteId }: { vote: PublicVote; voteId: string }) {
  const slug = useTenantSlug();
  const [email, setEmail] = useState('');
  const [postcode, setPostcode] = useState('');
  const [agrees, setAgrees] = useState(false);
  const [asked, setAsked] = useState(false);
  const form = useSubmit(['email', 'postcode', 'agrees'], async () => {
    if (vote.signUp && !agrees) {
      throw new ProblemError(400, 'Tick the box to say this is true of you.', {
        errors: [{ field: 'agrees', message: 'Tick the box to say this is true of you.' }],
      });
    }
    await callApi(
      signUpToVote,
      {
        params: { slug, voteId },
        body: { email, postcode: vote.asksPostcode ? postcode : '', agrees: true },
      },
      ANONYMOUS,
    );
    setAsked(true);
  });
  if (asked) {
    return (
      <Step heading="Check your email">
        <p className="text-lg text-ink">
          If {email} can vote, a link is on its way to it. The link works once, and nobody else can
          use your vote without it.
        </p>
        <p className="text-body text-muted">
          It can take a few minutes. If nothing arrives, look in your junk folder.
        </p>
        <div>
          <Button
            onClick={() => {
              setAsked(false);
            }}
          >
            Use another address
          </Button>
        </div>
      </Step>
    );
  }
  return (
    <form
      noValidate
      aria-label={vote.signUp ? 'Sign up to vote' : 'Get a new link'}
      onSubmit={form.onSubmit}
      className="flex flex-col gap-4"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="email"
        label="Email address"
        hint="We use it to send your link and to keep it to one vote each, and for nothing else."
        error={form.errorFor('email')}
      >
        <Input
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.currentTarget.value);
          }}
        />
      </FormField>
      {vote.asksPostcode && (
        <FormField
          id="postcode"
          label="Postcode"
          hint="To check you live in the area. We do not keep it."
          error={form.errorFor('postcode')}
        >
          <Input
            autoComplete="postal-code"
            className="w-40"
            value={postcode}
            onChange={(event) => {
              setPostcode(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
      {vote.signUp && (
        <div className="flex flex-col gap-1">
          <p className="text-body font-medium text-ink">Who may vote</p>
          <p className="text-lg whitespace-pre-line text-ink">{vote.eligibility}</p>
          <Checkbox
            id="agrees"
            label="This is true of me"
            className="justify-start"
            checked={agrees}
            onCheckedChange={setAgrees}
          />
          {form.errorFor('agrees') !== undefined && (
            <p className="text-body font-medium text-danger">{form.errorFor('agrees')}</p>
          )}
        </div>
      )}
      <div>
        <Button type="submit" className={big} aria-disabled={form.pending || undefined}>
          Email me a link
        </Button>
      </div>
    </form>
  );
}

/** What is on the ballot, for somebody reading before they vote. */
function OnTheBallot({ vote }: { vote: PublicVote }) {
  return (
    <section aria-labelledby="on-the-ballot" className="flex flex-col gap-3">
      <h2 id="on-the-ballot" className="text-2xl font-semibold tracking-tight text-ink">
        On the ballot
      </h2>
      <ol className="flex flex-col divide-y divide-divider">
        {vote.options.map((option, index) => (
          <li key={option.id} className="flex flex-col gap-1 py-4">
            <span className="text-lg font-medium text-ink">
              {String(index + 1)}. {option.title}
              {option.costMinor !== null && ` (${money(vote, option.costMinor)})`}
            </span>
            {option.withdrawn && (
              <span className="text-body text-ink">
                Withdrawn by its applicant, so you cannot vote for it.
              </span>
            )}
            {option.summary !== '' && (
              <span className="text-body whitespace-pre-line text-muted">{option.summary}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function WaysIn({
  vote,
  voteId,
  said,
  onKey,
}: {
  vote: PublicVote;
  voteId: string;
  /** Why the voter is back here, such as a code that was not known. */
  said: string;
  onKey: (key: string) => Promise<void>;
}) {
  const open = vote.state === 'open';
  return (
    <>
      {said !== '' && (
        <p role="alert" className="text-lg font-medium text-ink">
          {said}
        </p>
      )}
      {open && (
        <section className="flex flex-col gap-4">
          <h2 className="text-2xl font-semibold tracking-tight text-ink">Vote with a code</h2>
          <CodeForm onKey={onKey} />
        </section>
      )}
      <section className="flex flex-col gap-4">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">
          {vote.signUp ? 'Get a link to vote' : 'Lost your link?'}
        </h2>
        <p className="text-lg text-ink">
          {vote.signUp
            ? 'We send a link to your email address. It is yours alone and works once.'
            : `If ${vote.funder} has you on its list, we can email you a new link. The old one then stops working.`}
        </p>
        <LinkForm vote={vote} voteId={voteId} />
      </section>
    </>
  );
}

function Voting({
  vote,
  voteId,
  voterKey,
  onBack,
}: {
  vote: PublicVote;
  voteId: string;
  voterKey: string;
  /** Back to the start, for the next person or with why this one could not vote. */
  onBack: (said: string) => void;
}) {
  const slug = useTenantSlug();
  const [step, setStep] = useState<'choose' | 'check' | 'cast'>('choose');
  const [choices, setChoices] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const withdrawn = vote.options.filter((option) => option.withdrawn);
  const chosen = choices.flatMap((id) => vote.options.filter((option) => option.id === id));

  async function cast() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setFailure('');
    try {
      await callApi(
        castBallot,
        { params: { slug, voteId }, body: { key: voterKey, choices } },
        ANONYMOUS,
      );
      setStep('cast');
    } catch (error) {
      if (error instanceof ProblemError && (error.status === 409 || error.status === 404)) {
        onBack(error.message);
      } else setFailure(error instanceof ProblemError ? error.message : LOST);
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  if (step === 'cast') {
    return (
      <Step heading="Your vote is cast">
        <p className="text-lg text-ink">
          Thank you. Your vote is secret: nobody can see what you chose, change it or take it back,
          and that includes {vote.funder}.
        </p>
        <p className="text-lg text-ink">
          Voting closes at {ukMoment(vote.closesAt, vote.timeZone)}. The results will be on this
          page once {vote.funder} has told everybody on the ballot what it decided.
        </p>
        <div>
          <Button
            className={big}
            onClick={() => {
              onBack('');
            }}
          >
            Let somebody else vote on this device
          </Button>
        </div>
      </Step>
    );
  }
  if (step === 'check') {
    return (
      <Step heading="Check your vote">
        {failure !== '' && (
          <p role="alert" className="text-lg font-medium text-danger">
            {failure}
          </p>
        )}
        <p className="text-lg text-ink">
          {vote.kind === 'ranked' ? 'In this order, you chose:' : 'You chose:'}
        </p>
        <ol
          className={`flex flex-col gap-2 pl-6 text-lg font-medium text-ink ${vote.kind === 'ranked' ? 'list-decimal' : 'list-disc'}`}
        >
          {chosen.map((option) => (
            <li key={option.id}>{option.title}</li>
          ))}
        </ol>
        <p className="text-lg text-ink">You cannot change it once you cast it.</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="primary"
            className={big}
            aria-disabled={pending || undefined}
            onClick={() => void cast()}
          >
            {pending ? 'Casting your vote…' : 'Cast my vote'}
          </Button>
          <Button
            className={big}
            onClick={() => {
              if (!pending) setStep('choose');
            }}
          >
            Change my choices
          </Button>
        </div>
      </Step>
    );
  }
  return (
    <Step heading="Your vote">
      <form
        noValidate
        aria-label="Your vote"
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          const why = problemWith(vote, choices);
          setProblem(why ?? undefined);
          if (why === null) setStep('check');
          else document.getElementById(BALLOT_ID)?.focus();
        }}
      >
        {withdrawn.length > 0 && (
          <p className="text-lg text-ink">
            Withdrawn, so you cannot vote for {withdrawn.length === 1 ? 'it' : 'them'}:{' '}
            {withdrawn.map(({ title }) => title).join(', ')}.
          </p>
        )}
        <Ballot
          vote={{ ...vote, options: vote.options.filter((option) => !option.withdrawn) }}
          choices={choices}
          legend={askOf(vote)}
          error={problem}
          onChange={(next) => {
            setChoices(next);
            setProblem(undefined);
          }}
        />
        <div>
          <Button type="submit" variant="primary" className={big}>
            Check my vote
          </Button>
        </div>
      </form>
    </Step>
  );
}

function when(vote: PublicVote): string {
  const opens = ukMoment(vote.opensAt, vote.timeZone);
  const closes = ukMoment(vote.closesAt, vote.timeZone);
  switch (vote.state) {
    case 'upcoming':
      return `Voting opens at ${opens} and closes at ${closes}.`;
    case 'open':
      return `Voting is open until ${closes}.`;
    case 'closed':
      return `Voting closed at ${closes}. The results will be on this page once ${vote.funder} has told everybody on the ballot what it decided.`;
    case 'cancelled':
      return `${vote.funder} has cancelled this vote. No ballots will be counted.`;
    case 'published':
      return `Voting closed at ${closes}. These are the results.`;
  }
}

function Open({ vote, voteId, linkKey }: { vote: PublicVote; voteId: string; linkKey: string }) {
  const slug = useTenantSlug();
  const [voter, setVoter] = useState<{ key: string } | null>(null);
  const [said, setSaid] = useState('');
  const [checking, setChecking] = useState(linkKey !== '');
  const open = vote.state === 'open';

  const enter = useCallback(
    async (key: string) => {
      const answer = await callApi(
        checkVoter,
        { params: { slug, voteId }, body: { key } },
        ANONYMOUS,
      );
      return answer.voter;
    },
    [slug, voteId],
  );

  useEffect(() => {
    if (linkKey === '') return;
    let current = true;
    enter(linkKey)
      .then(
        (standing) => {
          if (!current) return;
          if (standing === 'ready' && open) setVoter({ key: linkKey });
          else setSaid(standing === 'ready' ? READY_EARLY : refusals[standing]);
        },
        (error: unknown) => {
          if (current) {
            setSaid(error instanceof ProblemError && error.status === 429 ? error.message : FAILED);
          }
        },
      )
      .finally(() => {
        if (current) setChecking(false);
      });
    return () => {
      current = false;
    };
  }, [enter, linkKey, open]);

  if (checking) return <LoadingState label="Checking your link" />;
  if (voter !== null) {
    return (
      <Voting
        key={voter.key}
        vote={vote}
        voteId={voteId}
        voterKey={voter.key}
        onBack={(why) => {
          setVoter(null);
          setSaid(why);
        }}
      />
    );
  }
  return (
    <>
      <WaysIn
        vote={vote}
        voteId={voteId}
        said={said}
        onKey={async (key) => {
          const standing = await enter(key);
          if (standing !== 'ready') {
            throw new ProblemError(400, refusals[standing], {
              errors: [{ field: 'code', message: refusals[standing] }],
            });
          }
          setSaid('');
          setVoter({ key });
        }}
      />
      <OnTheBallot vote={vote} />
    </>
  );
}

const READY_EARLY = 'Your link works. Keep the email, and open the link again once voting opens.';
const refusals = {
  voted: 'This link or code has already been used to vote. Each one works once.',
  unknown:
    'We do not recognise that link or code. Check it, or ask below for a new link if you vote by email.',
} as const;

function Page({ vote, voteId, linkKey }: { vote: PublicVote; voteId: string; linkKey: string }) {
  // Which vote, in the title of the browser tab.
  useRecordTitle(vote.title);
  return (
    <PageColumn>
      <div className="flex flex-col gap-4">
        <PageHeading className="text-3xl sm:text-4xl">{vote.title}</PageHeading>
        <div className="flex max-w-prose flex-col gap-4 text-lg text-ink">
          <p>{when(vote)}</p>
          {vote.introduction !== '' && <p className="whitespace-pre-line">{vote.introduction}</p>}
        </div>
      </div>
      {vote.results !== null ? (
        <Results vote={vote} results={vote.results} />
      ) : vote.state === 'open' || vote.state === 'upcoming' ? (
        <Open key={linkKey} vote={vote} voteId={voteId} linkKey={linkKey} />
      ) : (
        <OnTheBallot vote={vote} />
      )}
    </PageColumn>
  );
}

export default function VotePage() {
  const slug = useTenantSlug();
  const { voteId = '' } = useParams();
  const linkKey = useFragmentKey();
  const readVote = useCallback(
    () => callApi(getPublicVote, { params: { slug, voteId } }, ANONYMOUS),
    [slug, voteId],
  );
  const { read, retry } = useRead(readVote);
  if (read.status === 'ready') return <Page vote={read.data} voteId={voteId} linkKey={linkKey} />;
  return (
    <PageColumn>
      {read.status === 'failed' && read.missing ? (
        <NotFoundPage />
      ) : (
        <>
          <PageHeading className="text-3xl sm:text-4xl">Community vote</PageHeading>
          {read.status === 'loading' ? (
            <LoadingState label="Loading the vote" />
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
        </>
      )}
    </PageColumn>
  );
}
