// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Risk on an application or an organisation (issues 203 and 186): the
// rating at the top with the one the signals suggest, then each signal,
// then the incomes on record and the rating history one click away. A
// member gives the rating; the signals only suggest one.

import { isCurrency, minorFrom, plainAmount } from '@pixel-scientists/domain/platform';
import { ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Panel,
  Select,
  Tag,
  asProblem,
  useBaseCurrency,
  useLoad,
  useSubmit,
  useWording,
} from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';

import { incomeSources, riskRatings } from '../../contracts/index.ts';
import type {
  ApplicationRisk,
  IncomeInput,
  OrganisationRisk,
  Rating,
  RiskRating,
  SignalKind,
} from '../../contracts/index.ts';
import { enterIncome, loadApplicationRisk, loadOrganisationRisk, rate } from '../loaders.ts';
import { RISK_PATH, applicationPath, organisationLookupsPath } from '../paths.ts';
import {
  formatDay,
  formatMoment,
  incomeSourceWords,
  money,
  ratingTones,
  signalTitles,
} from '../words.ts';
import { SignalList } from './SignalList.tsx';

const INCOME_BOXES = ['income-amount', 'income-currency', 'income-year-end', 'income-source'];

function useRatingWords(): (rating: RiskRating) => string {
  const words = useWording();
  return (rating) => words(`risk.${rating}`);
}

const kindsWords = (kinds: readonly SignalKind[]): string =>
  kinds.length === 0
    ? 'no signals flagged'
    : kinds.map((kind) => signalTitles[kind].toLowerCase()).join(', ');

function RatingLine({
  rating,
  suggested,
  onRate,
}: {
  rating: Rating | null;
  suggested: RiskRating;
  onRate: (rating: RiskRating) => Promise<void>;
}) {
  const words = useRatingWords();
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2 text-body text-ink">
        {rating === null ? (
          <span className="text-muted">Not rated yet.</span>
        ) : (
          <>
            <Tag tone={ratingTones[rating.rating]}>{words(rating.rating)}</Tag>
            <span className="text-sm text-muted">
              Given {formatMoment(rating.ratedAt)}, with {kindsWords(rating.signals)}.
            </span>
          </>
        )}
      </p>
      <p className="text-body text-ink">
        The signals suggest <span className="font-medium">{words(suggested).toLowerCase()}</span>.
      </p>
      {choosing ? (
        <div role="group" aria-label="Rate the organisation" className="flex flex-wrap gap-2">
          {riskRatings.map((value) => (
            <Button
              key={value}
              variant={value === suggested ? 'primary' : 'secondary'}
              onClick={() => {
                void onRate(value).then(() => {
                  setChoosing(false);
                });
              }}
            >
              {words(value)}
            </Button>
          ))}
          <Button
            variant="quiet"
            onClick={() => {
              setChoosing(false);
            }}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <Button
          className="self-start"
          onClick={() => {
            setChoosing(true);
          }}
        >
          {rating === null ? 'Rate the organisation' : 'Change the rating'}
        </Button>
      )}
    </div>
  );
}

function IncomeForm({
  organisationId,
  onSaved,
  onCancel,
}: {
  organisationId: string;
  onSaved: (risk: OrganisationRisk) => void;
  onCancel: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(useBaseCurrency());
  const [yearEnd, setYearEnd] = useState<string | null>(null);
  const [source, setSource] = useState<IncomeInput['source']>('annual_accounts');
  const form = useSubmit(INCOME_BOXES, async () => {
    const plain = plainAmount(amount);
    const code = currency.trim().toUpperCase();
    // A code nobody knows goes to the server as it is, which says so beside its box.
    const incomeMinor = plain === null ? null : minorFrom(plain, isCurrency(code) ? code : 'GBP');
    if (incomeMinor === null) {
      throw new ProblemError(400, 'Check the income and try again.', {
        errors: [
          { field: 'income-amount', message: 'Enter the income as a number, such as 250000.' },
        ],
      });
    }
    onSaved(
      await enterIncome(organisationId, {
        incomeMinor,
        currency: code,
        yearEnd: yearEnd ?? '',
        source,
      }).catch((error: unknown) => {
        if (error instanceof ProblemError && error.errors.length > 0) {
          const boxes: Record<string, string> = {
            'body.incomeMinor': 'income-amount',
            'body.currency': 'income-currency',
            'body.yearEnd': 'income-year-end',
            'body.source': 'income-source',
          };
          throw new ProblemError(error.status, error.detail, {
            errors: error.errors.map(({ field, message }) => ({
              field: boxes[field] ?? field,
              message,
            })),
          });
        }
        throw error;
      }),
    );
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div className="flex flex-wrap gap-4">
        <FormField
          id="income-amount"
          label="Income for the year"
          hint="In whole units, such as 250000."
          error={form.errorFor('income-amount')}
          className="w-full max-w-xs"
        >
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(event) => {
              setAmount(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="income-currency"
          label="Currency"
          hint="Its three-letter code."
          error={form.errorFor('income-currency')}
          className="w-32"
        >
          <Input
            value={currency}
            maxLength={3}
            onChange={(event) => {
              setCurrency(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <DateInput
        legend="Year end"
        id="income-year-end"
        hint="The last day of the financial year, such as 31 3 2026."
        value={yearEnd}
        onChange={setYearEnd}
        error={form.errorFor('income-year-end')}
      />
      <FormField
        id="income-source"
        label="Where the figure comes from"
        error={form.errorFor('income-source')}
        className="w-full max-w-sm"
      >
        <Select
          value={source}
          onChange={(event) => {
            setSource(
              incomeSources.find((value) => value === event.currentTarget.value) ??
                'annual_accounts',
            );
          }}
        >
          {incomeSources.map((value) => (
            <option key={value} value={value}>
              {incomeSourceWords[value]}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the income
        </Button>
      </div>
    </form>
  );
}

function Feedback({ said, problem }: { said: string; problem: string }) {
  return (
    <>
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      {problem !== '' && <p className="text-body text-danger">{problem}</p>}
    </>
  );
}

/** An application's signals, with its organisation's rating. */
export function ApplicationRiskPanel({ applicationId }: { applicationId: string }) {
  const load = useMemo(() => () => loadApplicationRisk(applicationId), [applicationId]);
  const { state } = useLoad(load);
  const [risk, setRisk] = useState<ApplicationRisk | null>(null);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const shown = risk ?? (state.status === 'ready' ? state.value : null);
  if (shown === null) return null;

  async function onRate(rating: RiskRating) {
    if (shown === null || shown.organisationId === null) return;
    setSaid('');
    setProblem('');
    try {
      const organisation = await rate(shown.organisationId, rating);
      setRisk({ ...shown, rating: organisation.rating });
      setSaid('Rating saved.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  return (
    <Panel
      title="Risk"
      actions={
        shown.organisationId === null ? undefined : (
          <Link to={organisationLookupsPath(shown.organisationId)}>Organisation&apos;s risk</Link>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {shown.organisationId === null ? (
          <p className="text-body text-muted">
            An individual applies, so there is no organisation to rate. The signals below still
            apply.
          </p>
        ) : (
          <RatingLine rating={shown.rating} suggested={shown.suggested} onRate={onRate} />
        )}
        <Feedback said={said} problem={problem} />
        {shown.signals.length === 0 ? (
          <p className="text-body text-muted">
            No risk signals are switched on. <Link to={RISK_PATH}>Set the rules</Link>.
          </p>
        ) : (
          <SignalList signals={shown.signals} />
        )}
      </div>
    </Panel>
  );
}

/**
 * An organisation's rating, signals across its applications, incomes and
 * rating history. A page that has read the organisation's risk already passes
 * it as `read`, and the panel asks for it again only once it is changed.
 */
export function OrganisationRiskPanel({
  organisationId,
  read,
}: {
  organisationId: string;
  read?: OrganisationRisk;
}) {
  const load = useMemo(
    () => () => (read === undefined ? loadOrganisationRisk(organisationId) : Promise.resolve(read)),
    [organisationId, read],
  );
  const { state } = useLoad(load);
  const words = useRatingWords();
  const [risk, setRisk] = useState<OrganisationRisk | null>(null);
  const [adding, setAdding] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const shown = risk ?? (state.status === 'ready' ? state.value : null);
  if (shown === null) return null;

  async function onRate(rating: RiskRating) {
    setSaid('');
    setProblem('');
    try {
      setRisk(await rate(organisationId, rating));
      setSaid('Rating saved.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  return (
    <Panel title="Risk">
      <div className="flex flex-col gap-5">
        <RatingLine rating={shown.rating} suggested={shown.suggested} onRate={onRate} />
        <Feedback said={said} problem={problem} />
        {shown.applications.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold text-ink">Applications with signals flagged</h3>
            <ul className="flex flex-col gap-1">
              {shown.applications.map((application) => (
                <li key={application.applicationId}>
                  <Link to={applicationPath(application.applicationId)}>
                    {application.roundName === ''
                      ? 'An application'
                      : `Application to ${application.roundName}`}
                  </Link>
                  : {kindsWords(application.raised)}
                </li>
              ))}
            </ul>
          </section>
        )}
        {shown.signals.length > 0 && <SignalList signals={shown.signals} />}
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold text-ink">Income on record</h3>
          {shown.incomes.length === 0 ? (
            <p className="text-body text-muted">
              None yet. The registers give one when they hold accounts; otherwise enter it.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {shown.incomes.slice(0, 6).map((income) => (
                <li key={`${income.source}-${income.yearEnd}-${income.recordedAt}`}>
                  {money(income.incomeMinor, income.currency)} for the year to{' '}
                  {formatDay(income.yearEnd)}{' '}
                  <span className="text-sm text-muted">({incomeSourceWords[income.source]})</span>
                </li>
              ))}
            </ul>
          )}
          {adding ? (
            <IncomeForm
              organisationId={organisationId}
              onSaved={(next) => {
                setRisk(next);
                setAdding(false);
                setSaid('Income saved.');
              }}
              onCancel={() => {
                setAdding(false);
              }}
            />
          ) : (
            <Button
              className="self-start"
              onClick={() => {
                setAdding(true);
              }}
            >
              Enter an income
            </Button>
          )}
        </section>
        {shown.history.length > 1 && (
          <section className="flex flex-col gap-2">
            <Button
              variant="quiet"
              className="self-start"
              aria-expanded={showHistory}
              onClick={() => {
                setShowHistory(!showHistory);
              }}
            >
              {showHistory ? 'Hide' : 'Show'} earlier ratings ({String(shown.history.length - 1)})
            </Button>
            {showHistory && (
              <ul aria-label="Earlier ratings" className="flex flex-col gap-1">
                {shown.history.slice(1).map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center gap-2">
                    <Tag tone={ratingTones[entry.rating]}>{words(entry.rating)}</Tag>
                    <span className="text-sm text-muted">
                      {formatMoment(entry.ratedAt)}, with {kindsWords(entry.signals)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Panel>
  );
}
