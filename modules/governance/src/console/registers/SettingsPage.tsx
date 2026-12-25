// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words and rules for its registers (#394). Records
// keep the words they were given, so a change here never rewrites the past.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import {
  LEVELS,
  reviewConflictRuleLabels,
  reviewConflictRules,
  registerSettingsSchema,
  setRegisterSettings,
  SEVERITIES,
} from '../../contracts/index.ts';
import type {
  RegisterSettings,
  RegisterSettingsInput,
  ReviewConflictRule,
  SavedRegisterSettings,
} from '../../contracts/index.ts';
import { refuse } from '../forms.ts';
import { Gate } from '../Page.tsx';
import { GOVERNANCE_PATH } from '../paths.ts';
import { naming } from '../problems.ts';
import { SectionNav } from '../SectionNav.tsx';
import { parseWhole } from '../words.ts';
import { loadSettings } from './loaders.ts';
import { PickBox, TextArea, TextBox } from './parts.tsx';

const NUMBERS = [
  ['mediumFrom', 2, 25],
  ['highFrom', 2, 25],
  ['riskReviewMonths', 1, 24],
  ['policyReviewMonths', 1, 60],
  ['interestsMonths', 1, 36],
] as const;
type NumberKey = (typeof NUMBERS)[number][0];

type ListKey = 'riskCategories' | 'policyCategories' | 'incidentKinds';
type WordsKey = 'likelihoodWords' | 'impactWords' | 'severityWords';

const wordFields = (key: WordsKey, count: number) =>
  Array.from({ length: count }, (_, index) => `${key}-${String(index)}`);

const FIELDS = [
  ...wordFields('likelihoodWords', LEVELS.length),
  ...wordFields('impactWords', LEVELS.length),
  'mediumFrom',
  'highFrom',
  'riskCategories',
  'riskReviewMonths',
  'policyCategories',
  'policyReviewMonths',
  'incidentKinds',
  ...wordFields('severityWords', SEVERITIES.length),
  'interestsMonths',
  'reviewConflictRule',
];

/** `body.likelihoodWords.2` is its third box; a problem with the whole set shows on the first; a list is one box. */
function boxNamed(field: string): string {
  const [key = '', index = '0'] = field.replace(/^body\./, '').split('.');
  return key.endsWith('Words') ? `${key}-${index}` : key;
}

type Draft = Pick<RegisterSettings, WordsKey | 'reviewConflictRule'> &
  Record<ListKey | NumberKey, string>;

const draftOf = (settings: RegisterSettings): Draft => ({
  likelihoodWords: settings.likelihoodWords,
  impactWords: settings.impactWords,
  severityWords: settings.severityWords,
  reviewConflictRule: settings.reviewConflictRule,
  riskCategories: settings.riskCategories.join('\n'),
  policyCategories: settings.policyCategories.join('\n'),
  incidentKinds: settings.incidentKinds.join('\n'),
  mediumFrom: String(settings.mediumFrom),
  highFrom: String(settings.highFrom),
  riskReviewMonths: String(settings.riskReviewMonths),
  policyReviewMonths: String(settings.policyReviewMonths),
  interestsMonths: String(settings.interestsMonths),
});

const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** Keeps what a colleague has changed since the page was opened. */
const saveSettings = keepingOthers<SavedRegisterSettings, RegisterSettingsInput>({
  load: loadSettings,
  input: (settings) => registerSettingsSchema.parse(settings),
  send: (body, options) => call(setRegisterSettings, { body }, options),
});

function SettingsForm({ initial }: { initial: SavedRegisterSettings }) {
  const [settings, setSettings] = useState(initial);
  const [kept, setKept] = useState(() => draftOf(initial));
  const [draft, setDraft] = useState(kept);
  const [saves, setSaves] = useState(0);
  const said = useRef<HTMLParagraphElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(kept);
  useLeaveGuard(dirty);
  useEffect(() => {
    if (saves > 0) said.current?.focus();
  }, [saves]);
  const set = (change: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...change }));
  };
  const form = useSubmit(
    FIELDS,
    naming(boxNamed, async () => {
      const problems: { field: string; message: string }[] = [];
      const number = (key: NumberKey): number => {
        const [, min, max] = NUMBERS.find(([name]) => name === key) ?? [key, 1, 1];
        const parsed = parseWhole(
          draft[key],
          min,
          max,
          `Enter a whole number from ${String(min)} to ${String(max)}.`,
        );
        if ('value' in parsed) return parsed.value;
        problems.push({ field: key, message: parsed.problem });
        return min;
      };
      const numbers = {
        mediumFrom: number('mediumFrom'),
        highFrom: number('highFrom'),
        riskReviewMonths: number('riskReviewMonths'),
        policyReviewMonths: number('policyReviewMonths'),
        interestsMonths: number('interestsMonths'),
      };
      refuse(problems);
      const saved = await saveSettings(settings, {
        ...numbers,
        likelihoodWords: draft.likelihoodWords,
        impactWords: draft.impactWords,
        severityWords: draft.severityWords,
        reviewConflictRule: draft.reviewConflictRule,
        riskCategories: lines(draft.riskCategories),
        policyCategories: lines(draft.policyCategories),
        incidentKinds: lines(draft.incidentKinds),
      });
      const next = draftOf(saved);
      setSettings(saved);
      setKept(next);
      setDraft(next);
      setSaves((count) => count + 1);
    }),
  );

  const words = (key: WordsKey, legend: string, hint: string) => (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-body font-medium text-ink">{legend}</legend>
      <p className="text-body text-muted">{hint}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {draft[key].map((word, index) => (
          <TextBox
            key={index}
            form={form}
            id={`${key}-${String(index)}`}
            label={`Level ${String(index + 1)}`}
            value={word}
            onChange={(value) => {
              set({ [key]: draft[key].map((old, at) => (at === index ? value : old)) });
            }}
          />
        ))}
      </div>
    </fieldset>
  );
  const box = (key: NumberKey | ListKey) => ({
    form,
    id: key,
    value: draft[key],
    onChange: (value: string) => {
      set({ [key]: value });
    },
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p
        ref={said}
        tabIndex={-1}
        role="status"
        className="text-body font-medium text-success outline-none empty:hidden"
      >
        {saves > 0 && !dirty ? 'Settings saved.' : ''}
      </p>
      <Panel title="Risks">
        {words('likelihoodWords', 'How likely', 'From the least to the most likely.')}
        {words('impactWords', 'How serious', 'From the least to the most serious.')}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextBox
            {...box('mediumFrom')}
            label="Medium from a score of"
            hint="Likelihood times impact."
          />
          <TextBox {...box('highFrom')} label="High from a score of" hint="Up to 25." />
          <TextBox
            {...box('riskReviewMonths')}
            label="Months between risk reviews"
            hint="Each review can set its own date."
          />
        </div>
        <TextArea
          {...box('riskCategories')}
          label="Risk categories"
          hint="One to a line."
          rows={8}
        />
      </Panel>
      <Panel title="Policies">
        <TextArea
          {...box('policyCategories')}
          label="Policy categories"
          hint="One to a line."
          rows={7}
        />
        <TextBox
          {...box('policyReviewMonths')}
          label="Months between policy reviews"
          hint="For a new policy. Each one can have its own."
        />
      </Panel>
      <Panel title="Incidents">
        <TextArea
          {...box('incidentKinds')}
          label="Kinds of incident"
          hint="One to a line."
          rows={7}
        />
        {words('severityWords', 'How serious', 'The top two count as serious.')}
      </Panel>
      <Panel title="Interests">
        <TextBox
          {...box('interestsMonths')}
          label="Months before people confirm their interests again"
        />
        <PickBox
          form={form}
          id="reviewConflictRule"
          label="When a reviewer has declared an interest in an applicant"
          options={reviewConflictRules.map(
            (rule) => [rule, reviewConflictRuleLabels[rule]] as const,
          )}
          value={draft.reviewConflictRule}
          onChange={(value) => {
            set({ reviewConflictRule: value as ReviewConflictRule });
          }}
        />
        <p className="text-body text-muted">
          Sharing applications out automatically always leaves these reviewers out.
        </p>
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

function Settings() {
  const { state, retry } = useLoad(loadSettings);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Register settings' }]}
        title="Register settings"
        description="Your own words, categories and review times. What is already on record keeps the words it was given."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the settings" retry={retry}>
        {(settings) => <SettingsForm initial={settings} />}
      </WhenLoaded>
    </>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="governance.settings.manage" title="Register settings">
      <Settings />
    </Gate>
  );
}
