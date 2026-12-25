// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's risk rules (issues 203 and 186): its country risk list and
// threshold, the share of income a grant may ask for, whether earlier
// reports outstanding show, and how long a finished check stays good. A
// blank threshold switches its signal off. The country list is pasted, one
// country a line, so a published index loads in one go.

import { ProblemError } from '@pixel-scientists/domain/api';
import { countryCodes } from '@pixel-scientists/party/contracts';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  Textarea,
  WhenLoaded,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import { MAX_COUNTRY_SCORES } from '../../contracts/index.ts';
import type { RiskSettings } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { loadRiskSettings, saveRiskSettings } from '../loaders.ts';
import { SectionNav } from '../SectionNav.tsx';
import { countryName } from './SignalList.tsx';

const BOXES = [
  'country-threshold',
  'country-action',
  'country-source',
  'country-list',
  'size-percent',
  'size-action',
  'valid-months',
  'warning-days',
];

const byName = new Map(
  countryCodes.map((code) => [countryName(code).toLocaleLowerCase(LANGUAGE), code as string]),
);
const known = new Set<string>(countryCodes);

/** "GB, 12" or "United Kingdom, 12" a line; the problem with the first line that is wrong. */
export function parseCountries(
  text: string,
  lowerIsRiskier: boolean,
): { countries: { countryCode: string; score: number }[] } | { problem: string } {
  const countries: { countryCode: string; score: number }[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  for (const [index, line] of lines.entries()) {
    if (line === '') continue;
    const at = line.lastIndexOf(',');
    const place = (at < 0 ? '' : line.slice(0, at)).trim().replace(/^"|"$/g, '');
    const value = Number((at < 0 ? '' : line.slice(at + 1)).trim());
    const code = known.has(place.toUpperCase())
      ? place.toUpperCase()
      : byName.get(place.toLocaleLowerCase(LANGUAGE));
    const where = `Line ${String(index + 1)}`;
    if (code === undefined)
      return { problem: `${where}: name a country, or give its two-letter code.` };
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      return { problem: `${where}: give a whole number score from 0 to 100 after a comma.` };
    }
    if (seen.has(code)) return { problem: `${where}: ${countryName(code)} is listed twice.` };
    seen.add(code);
    countries.push({ countryCode: code, score: lowerIsRiskier ? 100 - value : value });
  }
  if (countries.length > MAX_COUNTRY_SCORES) {
    return { problem: `List no more than ${String(MAX_COUNTRY_SCORES)} countries.` };
  }
  return { countries };
}

const asText = (value: number | null) => (value === null ? '' : String(value));

/** A blank box is null; anything else must be a whole number in range. */
function whole(text: string, box: string, min: number, max: number, message: string) {
  if (text.trim() === '') return null;
  const value = Number(text.trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ProblemError(400, 'Check the rules and try again.', {
      errors: [{ field: box, message }],
    });
  }
  return value;
}

/** One country a line, as somebody types them. */
const linesOf = ({ countries }: RiskSettings): string =>
  countries.map(({ countryCode, score }) => `${countryCode}, ${String(score)}`).join('\n');

function Rules({ loaded }: { loaded: RiskSettings }) {
  const [threshold, setThreshold] = useState(asText(loaded.countryFlagAt));
  const [countryAction, setCountryAction] = useState(loaded.countryAction);
  const [source, setSource] = useState(loaded.countrySource);
  const [list, setList] = useState(() => linesOf(loaded));
  const [lowerIsRiskier, setLowerIsRiskier] = useState(false);
  const [percent, setPercent] = useState(asText(loaded.sizePercent));
  const [sizeAction, setSizeAction] = useState(loaded.sizeAction);
  const [reports, setReports] = useState(loaded.reportsShown);
  const [months, setMonths] = useState(asText(loaded.checkValidMonths));
  const [warning, setWarning] = useState(String(loaded.checkWarningDays));
  const [saved, setSaved] = useState<RiskSettings | null>(null);

  const form = useSubmit(BOXES, async () => {
    const parsed = parseCountries(list, lowerIsRiskier);
    if ('problem' in parsed) {
      throw new ProblemError(400, 'Check the rules and try again.', {
        errors: [{ field: 'country-list', message: parsed.problem }],
      });
    }
    const next = await saveRiskSettings(saved ?? loaded, {
      countryFlagAt: whole(
        threshold,
        'country-threshold',
        1,
        100,
        'Enter a score from 1 to 100, or leave it blank to switch the signal off.',
      ),
      countryAction: countryAction.trim(),
      countrySource: source.trim(),
      countries: parsed.countries,
      sizePercent: whole(
        percent,
        'size-percent',
        1,
        1000,
        'Enter a percentage from 1 to 1000, or leave it blank to switch the signal off.',
      ),
      sizeAction: sizeAction.trim(),
      reportsShown: reports,
      checkValidMonths: whole(
        months,
        'valid-months',
        1,
        120,
        'Enter a number of months from 1 to 120, or leave it blank if checks never run out.',
      ),
      checkWarningDays:
        whole(warning, 'warning-days', 0, 365, 'Enter a number of days from 0 to 365.') ?? 30,
    });
    setSaved(next);
    // What a colleague changed in the meantime is in it too.
    setThreshold(asText(next.countryFlagAt));
    setCountryAction(next.countryAction);
    setSource(next.countrySource);
    setPercent(asText(next.sizePercent));
    setSizeAction(next.sizeAction);
    setReports(next.reportsShown);
    setMonths(asText(next.checkValidMonths));
    setWarning(String(next.checkWarningDays));
    setList(linesOf(next));
    setLowerIsRiskier(false);
  });

  const field = (
    id: string,
    label: string,
    hint: string,
    value: string,
    set: (value: string) => void,
    width = 'w-40',
  ) => (
    <FormField id={id} label={label} hint={hint} error={form.errorFor(id)} className={width}>
      <Input
        value={value}
        onChange={(event) => {
          set(event.currentTarget.value);
        }}
      />
    </FormField>
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {saved !== null && (
        <Notice tone="success" title="Rules saved">
          <p>
            Every application and organisation now shows its signals by these rules.{' '}
            {saved.countries.length > 0 &&
              `${String(saved.countries.length)} countries are scored.`}
          </p>
        </Notice>
      )}
      <Panel title="Country risk">
        <p className="text-body text-ink">
          Score each country from 0 (lowest risk) to 100 (highest). A country of delivery that
          scores the threshold or more flags the application.
        </p>
        {field(
          'country-threshold',
          'Flag at a score of',
          'Leave it blank to switch this signal off.',
          threshold,
          setThreshold,
        )}
        {field(
          'country-action',
          'What to ask for when it is flagged',
          'Such as: Add the enhanced controls checklist and a finance call.',
          countryAction,
          setCountryAction,
          'w-full',
        )}
        {field(
          'country-source',
          'Where the scores come from',
          'Such as the index and its year, so colleagues know how current it is.',
          source,
          setSource,
          'w-full max-w-xl',
        )}
        <FormField
          id="country-list"
          label="Countries and scores"
          hint="One a line: the country's name or two-letter code, a comma, then its score. Paste a column pair straight from a spreadsheet."
          error={form.errorFor('country-list')}
        >
          <Textarea
            rows={10}
            value={list}
            onChange={(event) => {
              setList(event.currentTarget.value);
            }}
          />
        </FormField>
        <Checkbox
          className="self-start"
          label="These scores are higher for lower risk, as in a corruption perceptions index: turn them round as they save"
          checked={lowerIsRiskier}
          onCheckedChange={setLowerIsRiskier}
        />
      </Panel>
      <Panel title="Grant size against income">
        <p className="text-body text-ink">
          Compare the amount asked with the organisation&apos;s latest income, from the registers or
          entered by your team.
        </p>
        {field(
          'size-percent',
          'Flag when the ask is more than this percentage of income',
          'Leave it blank to switch this signal off.',
          percent,
          setPercent,
        )}
        {field(
          'size-action',
          'What to ask for when it is flagged',
          'Such as: Legal entity review before the award.',
          sizeAction,
          setSizeAction,
          'w-full',
        )}
      </Panel>
      <Panel title="Earlier reports outstanding">
        <Checkbox
          className="self-start"
          label="Show progress reports overdue on the organisation's earlier grants"
          checked={reports}
          onCheckedChange={setReports}
        />
      </Panel>
      <Panel title="When checks run out">
        {field(
          'valid-months',
          'A finished checklist stays good for (months)',
          'Leave it blank if checks never run out. Saving the answers again renews a check.',
          months,
          setMonths,
        )}
        {field(
          'warning-days',
          'Warn this many days before',
          'The check queue shows these as running out soon.',
          warning,
          setWarning,
        )}
      </Panel>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the rules
        </Button>
      </div>
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadRiskSettings);
  return (
    <WhenLoaded state={state} label="Loading the risk rules" retry={retry}>
      {(loaded) => <Rules loaded={loaded} />}
    </WhenLoaded>
  );
}

/** The funder's own risk rules. */
export default function RiskSettingsPage() {
  return (
    <Gate permission="assure.checklists.manage">
      <PageHeader
        title="Risk rules"
        description="The signals due diligence raises on each application and organisation, and when a finished check runs out."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
