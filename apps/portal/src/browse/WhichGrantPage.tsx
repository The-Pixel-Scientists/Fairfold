// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which of the funder's open grants fit, for anyone, before signing in:
// `/which-grant` (ADR 0116). Each grant's rules come from the API and the
// comparison is made here, so what a visitor types never leaves the page: it
// is not sent, put in the address or saved on the device.

import {
  checkFit,
  listPublicRoundChecks,
  listPublicRounds,
  postcodeDistrict,
  questionKey,
} from '@pixel-scientists/grants/contracts';
import type {
  Fit,
  Misfit,
  PublicCheckQuestion,
  PublicRound,
  PublicRoundCheck,
} from '@pixel-scientists/grants/contracts';
import {
  Button,
  buttonLook,
  CurrencyInput,
  EmptyState,
  FormField,
  Input,
  Link,
  RadioGroup,
  Tag,
  useSession,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { formatMoney } from '@pixel-scientists/domain/platform';
import { useCallback, useMemo, useState } from 'react';

import { callApi } from '../api.ts';
import { awardRange } from '../apply/format.ts';
import { Block } from '../apply/parts.tsx';
import { withQuery } from '../auth/redirects.ts';
import { PageIntro } from '../PageColumn.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { OPEN_GRANTS_PATH, SIGN_IN_PATH, openGrantPath, programmePath } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { EMPTY, useFitDraft } from './fitDraft.tsx';
import { ukMoment } from './format.ts';
import { PublicRead } from './parts.tsx';

const TITLE = 'Check which grants fit you';
const breadcrumbs = [homeCrumb, { label: 'Open grants', to: OPEN_GRANTS_PATH }, { label: TITLE }];

interface Grant {
  readonly round: PublicRound;
  readonly check: PublicRoundCheck;
}

/** The amount in an amount box: null where it is empty, and unclear where it is not an amount above nothing. */
function amountIn(value: unknown): number | 'unclear' | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && 'amountMinor' in value) {
    return typeof value.amountMinor === 'number' && value.amountMinor > 0
      ? value.amountMinor
      : 'unclear';
  }
  return 'unclear';
}

const applicantOptions = [
  { value: 'organisations', label: 'An organisation, such as a charity or a community group' },
  { value: 'individuals', label: 'A person, applying for themselves' },
] as const;

/** Each different question once, in the order the grants ask it, with the grants that do. */
function questionsAsked(grants: readonly Grant[]) {
  const asked = new Map<string, { question: PublicCheckQuestion; by: string[] }>();
  for (const { round, check } of grants) {
    for (const question of check.questions) {
      const key = questionKey(question);
      const found = asked.get(key);
      const { title } = round.programme;
      if (found === undefined) asked.set(key, { question, by: [title] });
      else if (!found.by.includes(title)) found.by.push(title);
    }
  }
  return [...asked].map(([key, value]) => ({ key, ...value }));
}

function misfitWords(misfit: Misfit): string {
  switch (misfit.kind) {
    case 'applicants':
      return misfit.takes === 'organisations'
        ? 'It is for organisations, not for people applying for themselves.'
        : 'It is for people applying for themselves, not for organisations.';
    case 'area':
      return `Your postcode is outside the area it funds: ${misfit.words}`;
    case 'tooMuch':
      return `The most you can ask for is ${formatMoney(misfit.most)}.`;
    case 'tooLittle':
      return `The least you can ask for is ${formatMoney(misfit.least)}.`;
    case 'question':
      return misfit.explanation;
  }
}

function verdict(fit: Fit): { label: string; tone: TagTone } {
  switch (fit.status) {
    case 'yes':
      return { label: 'Looks like a fit', tone: 'success' };
    case 'no':
      return { label: 'Not a fit', tone: 'neutral' };
    case 'unknown':
      return {
        label: fit.left === 1 ? '1 more answer needed' : `${String(fit.left)} more answers needed`,
        tone: 'info',
      };
  }
}

/** How many of each verdict there are, as one sentence. */
function summary(fits: readonly Fit[]): string {
  const count = (status: Fit['status']) => fits.filter((fit) => fit.status === status).length;
  const parts = [
    { n: count('yes'), one: 'looks like a fit', many: 'look like a fit' },
    { n: count('no'), one: 'is not a fit', many: 'are not a fit' },
    { n: count('unknown'), one: 'needs more answers', many: 'need more answers' },
  ].filter(({ n }) => n > 0);
  const words = parts.map(({ n, one, many }) => `${String(n)} ${n === 1 ? one : many}`);
  return `${words.join(', ')}.`;
}

function Result({ grant: { round, check }, fit }: { grant: Grant; fit: Fit }) {
  const { state } = useSession();
  const { label, tone } = verdict(fit);
  const next = programmePath(round.id);
  return (
    <li className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-5 sm:p-6">
      <div className="flex min-w-0 flex-col items-start gap-2">
        <Tag tone={tone}>{label}</Tag>
        <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {round.programme.title}
        </h3>
        <p className="text-sm text-muted">{round.title}</p>
      </div>
      {fit.status === 'no' && (
        <ul className="flex max-w-prose list-disc flex-col gap-2 pl-5 text-body text-ink">
          {fit.why.map((misfit) => {
            const words = misfitWords(misfit);
            return <li key={words}>{words}</li>;
          })}
        </ul>
      )}
      <dl className="flex flex-col gap-2 text-body text-ink">
        {check.area.words !== '' && (
          <div>
            <dt className="text-sm font-medium text-muted">Where it funds</dt>
            <dd>{check.area.words}</dd>
          </div>
        )}
        <div>
          <dt className="text-sm font-medium text-muted">You can ask for</dt>
          <dd className="tabular-nums">{awardRange(round.awardMinimum, round.awardMaximum)}</dd>
        </div>
        <div>
          <dt className="text-sm font-medium text-muted">Closes</dt>
          <dd>
            <time dateTime={round.closesAt}>{ukMoment(round.closesAt, round.timeZone)}</time>
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {fit.status === 'yes' && (
          <Link
            to={state.status === 'ready' ? next : withQuery(SIGN_IN_PATH, next)}
            {...buttonLook('primary', 'w-full sm:w-auto')}
          >
            {state.status === 'ready' ? 'Apply' : 'Sign in to apply'}{' '}
            <span className="sr-only">for {round.programme.title}</span>
          </Link>
        )}
        <Link to={openGrantPath(round.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Read more <span className="sr-only">about {round.programme.title}</span>
        </Link>
      </div>
    </li>
  );
}

function Checker({ grants }: { grants: readonly Grant[] }) {
  const [draft, setDraft] = useFitDraft();
  /** A box is told what is wrong with it once the visitor has left it, not while they type. */
  const [left, setLeft] = useState({ amount: false, postcode: false });
  /** Once someone says who is applying, only what the grants for them ask is worth answering. */
  const open = useMemo(
    () =>
      draft.applicant === ''
        ? grants
        : grants.filter(({ check }) => check.applicants === draft.applicant),
    [grants, draft.applicant],
  );
  const asked = useMemo(() => questionsAsked(open), [open]);

  const currencies = new Set(grants.map(({ round }) => round.awardMinimum.currency));
  const [currency] = currencies;
  const asksPostcode = open.some(({ check }) => check.area.postcodes.length > 0);

  const amountMinor = amountIn(draft.amount);
  const outward = postcodeDistrict(draft.postcode);
  const amountError =
    left.amount && amountMinor === 'unclear'
      ? 'Enter an amount in numbers, like 5,000.'
      : undefined;
  const postcodeError =
    left.postcode && draft.postcode.trim() !== '' && outward === null
      ? 'Enter a UK postcode, or the first half of one, like NE1.'
      : undefined;

  const fits = grants.map(({ round, check }) =>
    checkFit(round, check, {
      applicant: draft.applicant === '' ? null : draft.applicant,
      amountMinor,
      outward,
      questions: draft.questions,
    }),
  );

  return (
    <>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <RadioGroup
          name="applicant"
          legend="Who would be applying?"
          value={draft.applicant}
          options={applicantOptions}
          onValueChange={(value) => {
            const found = applicantOptions.find((option) => option.value === value);
            if (found !== undefined) setDraft({ ...draft, applicant: found.value });
          }}
        />
        {currencies.size === 1 && currency !== undefined && (
          <FormField
            id="amount"
            label="How much do you need? (optional)"
            hint="A rough figure is fine."
            error={amountError}
          >
            <CurrencyInput
              currency={currency}
              value={draft.amount}
              onBlur={() => {
                setLeft({ ...left, amount: true });
              }}
              onChange={(amount) => {
                setDraft({ ...draft, amount });
              }}
            />
          </FormField>
        )}
        {asksPostcode && (
          <FormField
            id="postcode"
            label="What is the postcode where the work will happen?"
            hint="The first half is enough, like NE1."
            error={postcodeError}
          >
            <Input
              className="max-w-48"
              autoComplete="off"
              spellCheck={false}
              value={draft.postcode}
              onBlur={() => {
                setLeft({ ...left, postcode: true });
              }}
              onChange={(event) => {
                setDraft({ ...draft, postcode: event.currentTarget.value });
              }}
            />
          </FormField>
        )}
        {asked.map(({ key, question, by }, index) => (
          <RadioGroup
            key={key}
            name={`question-${String(index)}`}
            legend={question.label}
            hint={by.length === open.length ? undefined : `For ${by.join(', ')}`}
            value={String(draft.questions.get(key) ?? '')}
            options={question.answers.map((answer, at) => ({
              value: String(at),
              label: answer.label,
            }))}
            onValueChange={(value) => {
              setDraft({ ...draft, questions: new Map(draft.questions).set(key, Number(value)) });
            }}
          />
        ))}
        <div>
          <Button
            onClick={() => {
              setDraft(EMPTY);
              setLeft({ amount: false, postcode: false });
            }}
          >
            Clear my answers
          </Button>
        </div>
      </form>
      <Block title="How each grant fits">
        <p role="status" className="text-body text-ink">
          {summary(fits)}
        </p>
        <ul role="list" className="flex flex-col gap-4">
          {grants.map((grant, index) => {
            const fit = fits[index];
            return fit !== undefined && <Result key={grant.round.id} grant={grant} fit={fit} />;
          })}
        </ul>
        <p className="max-w-prose text-body text-muted">
          This is a guide, not a decision. The form may ask you more, and the funder decides.
        </p>
      </Block>
    </>
  );
}

/** Every open grant with what it checks. One that opened or closed between the two answers is left out. */
export default function WhichGrantPage() {
  const slug = useTenantSlug();
  const readGrants = useCallback(async (): Promise<readonly Grant[]> => {
    const input = { params: { slug } };
    const [{ rounds }, { checks }] = await Promise.all([
      callApi(listPublicRounds, input, { anonymous: true }),
      callApi(listPublicRoundChecks, input, { anonymous: true }),
    ]);
    const found = new Map(checks.map((check) => [check.roundId, check]));
    return rounds.flatMap((round) => {
      const check = found.get(round.id);
      return check === undefined ? [] : [{ round, check }];
    });
  }, [slug]);
  const { read, retry } = useRead(readGrants);
  return (
    <PublicRead title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry} none={[]}>
      {(grants) => (
        <>
          <PageIntro title={TITLE} breadcrumbs={breadcrumbs}>
            {grants.length > 0 && (
              <>
                <p>Answer what you can. You will see which open grants fit as you go.</p>
                <p>
                  We don’t see your answers. They go when you close or reload this page, or sign
                  out.
                </p>
              </>
            )}
          </PageIntro>
          {grants.length === 0 ? (
            <EmptyState title="There are no open grants at the moment">
              <p>Check back later. When a grant opens for applications, you can check it here.</p>
            </EmptyState>
          ) : (
            <Checker grants={grants} />
          )}
        </>
      )}
    </PublicRead>
  );
}
