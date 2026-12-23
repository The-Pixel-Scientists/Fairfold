// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation recruits: its rules, its stages from applying to an
// outcome, its scale and its own lists. Whatever is taken out keeps its
// history.

import { call } from '@pixel-scientists/domain/api';
import { monitoringQuestions } from '@pixel-scientists/domain/forms';
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorSummary,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  counted,
  Entry,
  keep,
  LinkButton,
  moved,
  naming,
  pathField,
  send,
  TextField,
  typedNumber,
  without,
  wrongIn,
} from '@pixel-scientists/ui/tool';
import type { Kept } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  listNames,
  MAX_LIST_ITEMS,
  MAX_SCORES,
  MAX_STAGES,
  saveRecruitmentSettings,
  stageKinds,
} from '../contracts/index.ts';
import type { ListName, Settings, SettingsInput, StageKind } from '../contracts/index.ts';
import { loadSettings } from './loaders.ts';
import { Gate } from './Page.tsx';
import { RECRUITMENT_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';

const kindHelp: Readonly<Record<StageKind, string>> = {
  sift: 'Shortlisting: the panel reads and scores',
  interview: 'Interview: they can have a time',
  offer: 'Offer: the job is offered to them',
  hired: 'Hired: they said yes',
  unsuccessful: 'Not taken further: a reason is asked for',
  withdrawn: 'Withdrew: they chose to stop',
};

const listWords: Readonly<Record<ListName, { title: string; about: string; add: string }>> = {
  contract: {
    title: 'Kinds of contract',
    about: 'The advert shows the one you choose.',
    add: 'Add a contract',
  },
  document: {
    title: 'Files you can ask for',
    about: 'Each vacancy picks which it wants. The panel is not shown them while names are hidden.',
    add: 'Add a file',
  },
  heard: {
    title: 'Where people hear of a job',
    about: 'Candidates choose one when they apply, and the figures count them.',
    add: 'Add a place',
  },
  reason: {
    title: 'Reasons for not taking someone further',
    about: 'Staff choose one each time. Candidates are not shown it on the portal.',
    add: 'Add a reason',
  },
  offer_check: {
    title: 'What you see before someone starts',
    about:
      'Such as the right to work or a criminal record check. Fairfold records that it was seen, by whom, the day and its level. It does not carry out checks, and never keeps what one says.',
    add: 'Add something to see',
  },
};

type StageDraft = Kept<SettingsInput['stages'][number]> & { readonly candidates: number };
type ItemDraft = Kept<SettingsInput['lists'][number]>;

interface Draft {
  rules: Omit<
    SettingsInput['rules'],
    'scorersNeeded' | 'scoreWords' | 'keepMonths' | 'keepHiredMonths'
  > & {
    readonly scorersNeeded: string;
    /** One meaning on each line, from 0 up. */
    readonly scoreWords: string;
    readonly keepMonths: string;
    readonly keepHiredMonths: string;
  };
  stages: readonly StageDraft[];
  lists: readonly ItemDraft[];
}

const draftOf = ({ rules, stages, lists }: Settings): Draft => ({
  rules: {
    ...rules,
    scorersNeeded: String(rules.scorersNeeded),
    scoreWords: rules.scoreWords.join('\n'),
    keepMonths: String(rules.keepMonths),
    keepHiredMonths: String(rules.keepHiredMonths),
  },
  stages: stages.map(keep),
  lists: lists.map(keep),
});

const inputOf = ({ rules, stages, lists }: Draft): SettingsInput => ({
  rules: {
    ...rules,
    scorersNeeded: typedNumber(rules.scorersNeeded),
    scoreWords: rules.scoreWords
      .split('\n')
      .map((words) => words.trim())
      .filter((words) => words !== ''),
    keepMonths: typedNumber(rules.keepMonths),
    keepHiredMonths: typedNumber(rules.keepHiredMonths),
  },
  stages: stages.map((stage) => send(stage, 'key', 'candidates')),
  lists: lists.map((item) => send(item, 'key')),
});

const fieldsOf = (draft: Draft): string[] => [
  'rules-intro',
  'rules-scorersNeeded',
  'rules-scoreWords',
  'rules-keepMonths',
  'rules-keepHiredMonths',
  'rules-monitoringQuestions',
  'stages',
  ...draft.stages.flatMap((_, index) =>
    ['name', 'kind', 'portalWords'].map((name) => `stages-${String(index)}-${name}`),
  ),
  ...draft.lists.map((_, index) => `lists-${String(index)}-name`),
];

const stageSummary = ({ kind, candidates }: StageDraft): string =>
  `${kindHelp[kind]}.${
    candidates === 0 ? '' : ` ${counted(candidates, 'candidate', 'candidates')} here now.`
  }`;

function Form({ settings, onSaved }: { settings: Settings; onSaved: (next: Settings) => void }) {
  const [initial] = useState(() => draftOf(settings));
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const form = useSubmit(
    fieldsOf(draft),
    // One score's error shows beside the box they are all typed in.
    naming(
      (field) => pathField(field).replace(/^(rules-(?:scoreWords|monitoringQuestions))-\d+$/, '$1'),
      async () => {
        const saved = await call(saveRecruitmentSettings, { body: inputOf(draft) });
        setDone(true);
        onSaved(saved);
      },
    ),
  );
  const rule = (change: Partial<Draft['rules']>) => {
    setDraft({ ...draft, rules: { ...draft.rules, ...change } });
  };
  const stage = (index: number, change: Partial<StageDraft>) => {
    setDraft({
      ...draft,
      stages: draft.stages.map((item, at) => (at === index ? { ...item, ...change } : item)),
    });
  };
  const { rules } = draft;
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-4xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Rules">
        <div className="flex flex-col gap-5">
          <AreaField
            form={form}
            id="rules-intro"
            label="Welcome on the portal (optional)"
            hint="Anyone reads this above your open jobs."
            value={rules.intro}
            onChange={(intro) => {
              rule({ intro });
            }}
          />
          <div className="flex flex-col gap-2">
            <Checkbox
              label="Someone else approves each vacancy before it is advertised"
              checked={rules.needsApproval}
              onCheckedChange={(needsApproval) => {
                rule({ needsApproval });
              }}
            />
            <Checkbox
              label="A new vacancy hides who candidates are while the panel shortlists"
              checked={rules.blind}
              onCheckedChange={(blind) => {
                rule({ blind });
              }}
            />
            <Checkbox
              label="Email candidates when there is news about their application"
              checked={rules.emailsCandidates}
              onCheckedChange={(emailsCandidates) => {
                rule({ emailsCandidates });
              }}
            />
          </div>
          <p className="max-w-prose text-sm text-muted">
            An email says there is news and links to the portal. It never says what the news is.
          </p>
        </div>
      </Panel>
      <Panel title="Scoring">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="rules-scorersNeeded"
            type="number"
            label="How many people score each candidate at shortlisting"
            hint="Each vacancy starts with this and can change it."
            value={rules.scorersNeeded}
            onChange={(scorersNeeded) => {
              rule({ scorersNeeded });
            }}
          />
          <AreaField
            form={form}
            id="rules-scoreWords"
            label="What each score means"
            hint={`One on each line, starting from 0, up to ${String(MAX_SCORES)}. A vacancy keeps the scale it was made with.`}
            rows={6}
            value={rules.scoreWords}
            onChange={(scoreWords) => {
              rule({ scoreWords });
            }}
          />
        </div>
      </Panel>
      <Panel title="How long records are kept">
        <div className="flex flex-col gap-5">
          <p className="max-w-prose text-body text-muted">
            What is held about a candidate is deleted by itself this long after their application
            ends. The figures still count them.
          </p>
          <TextField
            form={form}
            id="rules-keepMonths"
            type="number"
            label="Months to keep someone who was not hired"
            value={rules.keepMonths}
            onChange={(keepMonths) => {
              rule({ keepMonths });
            }}
          />
          <TextField
            form={form}
            id="rules-keepHiredMonths"
            type="number"
            label="Months to keep someone who was hired"
            hint="Fairfold does not hold staff records, so move what you need before then."
            value={rules.keepHiredMonths}
            onChange={(keepHiredMonths) => {
              rule({ keepHiredMonths });
            }}
          />
        </div>
      </Panel>
      <Panel title="Equality monitoring">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            Candidates can answer after they apply, if they agree to. Nobody here can read one
            person’s answers. Reporting counts them once a year is over, and hides small numbers.
          </p>
          <fieldset
            id="rules-monitoringQuestions"
            tabIndex={-1}
            className="grid gap-2 sm:grid-cols-2"
          >
            <legend className="mb-2 text-body font-medium text-ink">Questions to ask</legend>
            {[...monitoringQuestions].map(([id, question]) => (
              <Checkbox
                key={id}
                label={question.label}
                checked={rules.monitoringQuestions.includes(id)}
                onCheckedChange={(ask) => {
                  rule({
                    monitoringQuestions: [...monitoringQuestions.keys()].filter((each) =>
                      each === id ? ask : rules.monitoringQuestions.includes(each),
                    ),
                  });
                }}
              />
            ))}
          </fieldset>
        </div>
      </Panel>
      <Panel title="Stages, from applying to an outcome">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            In the order people usually go through them. Someone new starts at the first
            shortlisting stage. Keep one each for shortlisting, offers, people hired, people not
            taken further and people who withdrew.
          </p>
          <ol
            id="stages"
            tabIndex={-1}
            className="flex flex-col divide-y divide-divider border-y border-divider"
          >
            {draft.stages.map((each, index) => {
              const box = (name: string) => `stages-${String(index)}-${name}`;
              return (
                <Entry
                  key={each.key}
                  name={each.name}
                  index={index}
                  last={index === draft.stages.length - 1}
                  summary={stageSummary(each)}
                  startOpen={each.id === null}
                  wrong={wrongIn(form, box(''))}
                  onMove={(to) => {
                    setDraft({ ...draft, stages: moved(draft.stages, index, to) });
                  }}
                  onRemove={() => {
                    setDraft({ ...draft, stages: without(draft.stages, index) });
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      form={form}
                      id={box('name')}
                      label="Name"
                      value={each.name}
                      onChange={(name) => {
                        stage(index, { name });
                      }}
                    />
                    <ChoiceField
                      form={form}
                      id={box('kind')}
                      label="What it means"
                      none={null}
                      value={each.kind}
                      onChange={(value) => {
                        const kind = stageKinds.find((one) => one === value);
                        if (kind !== undefined) stage(index, { kind });
                      }}
                      options={stageKinds.map((value) => ({ value, label: kindHelp[value] }))}
                    />
                  </div>
                  <TextField
                    form={form}
                    id={box('portalWords')}
                    label="What they read on the portal (optional)"
                    hint={
                      each.name === ''
                        ? 'Empty shows the stage’s name.'
                        : `Empty shows “${each.name}”.`
                    }
                    value={each.portalWords}
                    onChange={(portalWords) => {
                      stage(index, { portalWords });
                    }}
                  />
                </Entry>
              );
            })}
          </ol>
          {draft.stages.length < MAX_STAGES && (
            <div>
              <Button
                onClick={() => {
                  setDraft({
                    ...draft,
                    stages: [
                      ...draft.stages,
                      keep({
                        id: null,
                        name: '',
                        kind: 'interview' as const,
                        portalWords: '',
                        candidates: 0,
                      }),
                    ],
                  });
                }}
              >
                Add a stage
              </Button>
            </div>
          )}
        </div>
      </Panel>
      {listNames.map((list) => {
        const own = draft.lists.flatMap((each, index) =>
          each.list === list ? [{ each, index }] : [],
        );
        const words = listWords[list];
        return (
          <Panel key={list} title={words.title}>
            <div className="flex flex-col gap-4">
              <p className="max-w-prose text-body text-muted">{words.about}</p>
              <ol className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden">
                {own.map(({ each, index }, place) => (
                  <Entry
                    key={each.key}
                    name={each.name}
                    index={place}
                    last={place === own.length - 1}
                    onMove={(to) => {
                      setDraft({
                        ...draft,
                        lists: moved(draft.lists, index, own[to]?.index ?? index),
                      });
                    }}
                    onRemove={() => {
                      setDraft({ ...draft, lists: without(draft.lists, index) });
                    }}
                  >
                    <TextField
                      form={form}
                      id={`lists-${String(index)}-name`}
                      label="Name"
                      value={each.name}
                      onChange={(name) => {
                        setDraft({
                          ...draft,
                          lists: draft.lists.map((item, at) =>
                            at === index ? { ...item, name } : item,
                          ),
                        });
                      }}
                    />
                  </Entry>
                ))}
              </ol>
              {draft.lists.length < MAX_LIST_ITEMS && (
                <div>
                  <Button
                    onClick={() => {
                      setDraft({
                        ...draft,
                        lists: [...draft.lists, keep({ id: null, list, name: '' })],
                      });
                    }}
                  >
                    {words.add}
                  </Button>
                </div>
              )}
            </div>
          </Panel>
        );
      })}
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadSettings);
  const [saved, setSaved] = useState<{ settings: Settings; round: number } | null>(null);
  return (
    <WhenLoaded state={state} label="Loading the settings" retry={retry}>
      {(settings) =>
        settings.setUp ? (
          <>
            <p role="status" className="text-body text-ink empty:hidden">
              {saved !== null && 'The settings are saved.'}
            </p>
            <Form
              key={saved?.round ?? 0}
              settings={saved?.settings ?? settings}
              onSaved={(next) => {
                setSaved({ settings: next, round: (saved?.round ?? 0) + 1 });
                window.scrollTo({ top: 0 });
              }}
            />
          </>
        ) : (
          <EmptyState
            title="Set recruitment up first"
            action={<LinkButton to={RECRUITMENT_PATH}>Go to the overview</LinkButton>}
          >
            <p>Start from the suggested stages, scale and lists, then change them here.</p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="people.settings.manage" title="Settings">
      <PageHeader
        title="Recruitment settings"
        description="Your rules, stages, scale and lists. Taking something out keeps the history of it."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
