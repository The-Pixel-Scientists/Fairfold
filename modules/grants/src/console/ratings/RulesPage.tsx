// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a grant and a programme turn amber and red, as the organisation sets
// it (ADR 0126): `/rating-rules`. Every check and measure has two numbers
// and can be switched off, and a line says what they come to.

import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  useAnnounce,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { naming, typedNumber, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  ratingCheckKeys,
  ratingChecks,
  ratingRulesInputSchema,
  scorecardMeasureKeys,
  scorecardMeasures,
  shippedRules,
} from '../../contracts/index.ts';
import type { CheckThresholds, RatingRulesInput, SavedRatingRules } from '../../contracts/index.ts';
import { ManagePage } from '../programme/Page.tsx';
import { refuseUnless } from '../programme/problems.ts';
import { loadRules, saveRules } from './loaders.ts';
import { SCORECARD_PATH } from './paths.ts';
import { RatingKey, RatingMark } from './RatingTag.tsx';

const TITLE = 'Rating thresholds';

type Part = 'checks' | 'measures';

/** One pair of numbers as typed. */
interface Typed {
  readonly on: boolean;
  readonly amber: string;
  readonly red: string;
}

interface Line {
  readonly part: Part;
  readonly key: string;
  readonly label: string;
  readonly about: string;
  /** What the two numbers count, after the box. */
  readonly unit: keyof typeof spokenUnits;
  /** "from" where a higher number is worse, "below" where a lower one is. */
  readonly turns: 'from' | 'below';
}

const spokenUnits = {
  days: 'in days',
  '%': 'as a percentage',
  'of 25': 'out of 25',
} as const;

const units = { days: 'days', percent: '%', score: 'of 25' } as const;

const lines: readonly Line[] = [
  ...ratingCheckKeys.map((key) => ({
    part: 'checks' as const,
    key,
    label: ratingChecks[key].label,
    about: ratingChecks[key].about,
    unit: units[ratingChecks[key].unit],
    turns: 'from' as const,
  })),
  ...scorecardMeasureKeys.map((key) => ({
    part: 'measures' as const,
    key,
    label: scorecardMeasures[key].label,
    about: scorecardMeasures[key].about,
    unit: '%' as const,
    turns: scorecardMeasures[key].good === 'high' ? ('below' as const) : ('from' as const),
  })),
];

const boxOf = ({ part, key }: Pick<Line, 'part' | 'key'>, box: string) => `${part}-${key}-${box}`;

const boxes = lines.flatMap((line) => ['on', 'amber', 'red'].map((box) => boxOf(line, box)));

/** `body.checks.reports.red` is the box `checks-reports-red`. */
const boxFor = (field: string) => field.replace(/^body\./, '').replaceAll('.', '-');

const rank = (field: string) => {
  const at = boxes.indexOf(boxFor(field));
  return at === -1 ? boxes.length : at;
};

type Draft = Readonly<Record<string, Typed>>;

const typed = ({ on, amber, red }: CheckThresholds): Typed => ({
  on,
  amber: String(amber),
  red: String(red),
});

/** The saved rules as typed, by `part-key`. */
const draftOf = ({ checks, measures }: Pick<SavedRatingRules, 'checks' | 'measures'>): Draft =>
  Object.fromEntries([
    ...ratingCheckKeys.map((key) => [`checks-${key}`, typed(checks[key])] as const),
    ...scorecardMeasureKeys.map((key) => [`measures-${key}`, typed(measures[key])] as const),
  ]);

const EMPTY: Typed = { on: false, amber: '', red: '' };

function bodyOf(draft: Draft): RatingRulesInput {
  const numbers = (id: string) => {
    const { on, amber, red } = draft[id] ?? EMPTY;
    return { on, amber: typedNumber(amber), red: typedNumber(red) };
  };
  return {
    checks: Object.fromEntries(ratingCheckKeys.map((key) => [key, numbers(`checks-${key}`)])),
    measures: Object.fromEntries(
      scorecardMeasureKeys.map((key) => [key, numbers(`measures-${key}`)]),
    ),
  } as RatingRulesInput;
}

function RuleRow({
  line,
  value,
  errorFor,
  onChange,
}: {
  line: Line;
  value: Typed;
  errorFor: (field: string) => string | undefined;
  onChange: (change: Partial<Typed>) => void;
}) {
  const wrong = errorFor(boxOf(line, 'on'));
  return (
    <li className="grid gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex flex-col gap-1">
        <Checkbox
          id={boxOf(line, 'on')}
          label={line.label}
          checked={value.on}
          aria-describedby={boxOf(line, 'about')}
          onCheckedChange={(on) => {
            onChange({ on });
          }}
        />
        <p id={boxOf(line, 'about')} className="max-w-prose pl-7 text-sm text-muted">
          {line.about}
        </p>
        {wrong !== undefined && <p className="text-sm font-medium text-danger">{wrong}</p>}
      </div>
      {value.on && (
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3 max-lg:pl-7">
          {(['amber', 'red'] as const).map((rating) => (
            <FormField
              key={rating}
              id={boxOf(line, rating)}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <RatingMark rating={rating} />
                  {rating === 'amber' ? 'Amber' : 'Red'} {line.turns}
                  <span className="sr-only">
                    , {line.label}, {spokenUnits[line.unit]}
                  </span>
                </span>
              }
              error={errorFor(boxOf(line, rating))}
              className="w-36"
            >
              <span className="flex items-center gap-2">
                <span className="w-20 shrink-0">
                  <Input
                    inputMode="numeric"
                    autoComplete="off"
                    value={value[rating]}
                    onChange={(event) => {
                      onChange({ [rating]: event.currentTarget.value });
                    }}
                  />
                </span>
                <span aria-hidden="true" className="text-body whitespace-nowrap text-muted">
                  {line.unit}
                </span>
              </span>
            </FormField>
          ))}
        </div>
      )}
    </li>
  );
}

function RulesForm({ initial }: { initial: SavedRatingRules }) {
  const opened = useOpened(initial);
  const announce = useAnnounce();
  const [saved, setSaved] = useState(() => draftOf(initial));
  const [draft, setDraft] = useState(saved);
  useLeaveGuard(JSON.stringify(draft) !== JSON.stringify(saved));
  const form = useSubmit(
    boxes,
    naming(boxFor, async () => {
      const body = bodyOf(draft);
      refuseUnless(ratingRulesInputSchema, body, [], rank);
      const next = draftOf(await opened((options) => saveRules(body, options)));
      setDraft(next);
      setSaved(next);
      announce('Thresholds saved');
    }),
  );
  const rows = (part: Part) => (
    <ul role="list" className="flex flex-col divide-y divide-divider">
      {lines
        .filter((line) => line.part === part)
        .map((line) => {
          const id = `${line.part}-${line.key}`;
          return (
            <RuleRow
              key={id}
              line={line}
              value={draft[id] ?? EMPTY}
              errorFor={form.errorFor}
              onChange={(change) => {
                setDraft((now) => ({ ...now, [id]: { ...(now[id] ?? EMPTY), ...change } }));
              }}
            />
          );
        })}
    </ul>
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Each grant">
        <div className="-mt-2 flex flex-col gap-2">
          <p className="max-w-prose text-body text-ink">
            A live grant is as red as its reddest check. A check with nothing to look at, such as
            spending on a grant with no budget, is left out and never counts as green.
          </p>
          <RatingKey none />
        </div>
        {rows('checks')}
      </Panel>
      <Panel title="Each programme">
        <p className="-mt-2 max-w-prose text-body text-ink">
          A programme is as red as its reddest figure on the scorecard. A report or a payment is on
          time until the day its check above would turn a grant amber.
        </p>
        {rows('measures')}
      </Panel>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the thresholds
        </Button>
        <Button
          onClick={() => {
            setDraft(draftOf(shippedRules));
            announce('The usual thresholds are filled in. Save to use them.');
          }}
        >
          Fill in the usual ones
        </Button>
      </div>
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadRules);
  return (
    <WhenLoaded state={state} label="Loading the thresholds" retry={retry}>
      {(rules) => <RulesForm initial={rules} />}
    </WhenLoaded>
  );
}

export default function RulesPage() {
  return (
    <ManagePage title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Scorecard', to: SCORECARD_PATH }, { label: TITLE }]}
        description="When a grant and a programme turn amber and red. A change applies at once, to past months on the scorecard too."
      />
      <Loaded />
    </ManagePage>
  );
}
