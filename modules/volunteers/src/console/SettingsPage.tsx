// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the organisation runs volunteering, saved as one document: its rules,
// its stages from first contact to leaving, what it asks people for, and its
// own lists. Whatever is taken out keeps its history.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  CurrencyInput,
  EmptyState,
  ErrorSummary,
  FormField,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  MAX_LEVELS,
  MAX_LIST_ITEMS,
  MAX_REQUIREMENTS,
  MAX_STAGES,
  requirementKinds,
  saveVolunteerSettings,
  stageGates,
  stageKinds,
} from '../contracts/index.ts';
import type { ListName, Settings, SettingsInput } from '../contracts/index.ts';
import { AreaField, ChoiceField, TextField } from './fields.tsx';
import { loadSettings } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { VOLUNTEERS_PATH } from './paths.ts';
import { naming, pathField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { counted, requirementKindWords, stageKindWords } from './words.ts';

const gateWords = {
  none: 'Nothing: people can move here at any time',
  warn: 'Warn whoever moves them, and let them go ahead',
  block: 'Stop them moving here until everything is in place',
} as const;

const gateSaid = {
  warn: 'Warns if something is missing',
  block: 'Stops anyone with something missing',
} as const;

const kindHelp = {
  applying: 'Applying: not started yet',
  active: 'Active: volunteering now',
  paused: 'Paused: taking a break',
  ended: 'Ended: finished or not taken on',
} as const;

const listWords: Readonly<Record<ListName, { title: string; about: string; one: string }>> = {
  expense_kind: {
    title: 'What people can claim for',
    about: 'Give a unit and a rate for anything paid by the mile, or leave both empty.',
    one: 'expense',
  },
  leaving_reason: {
    title: 'Reasons for leaving',
    about: 'Staff choose one when someone leaves. The figures count them.',
    one: 'reason',
  },
  thanks_kind: {
    title: 'Ways you thank people',
    about: 'Such as a card, an award or a message.',
    one: 'thank-you',
  },
};

/** One entry in a list being edited: `key` tells it apart on the page and is never sent. */
type Kept<T> = T & { readonly key: string };

const keep = <T,>(item: T): Kept<T> => ({ ...item, key: crypto.randomUUID() });

/** `item` without the fields the API does not take back, such as the counts it shows beside each. */
function send<T extends object, K extends keyof T>(item: T, ...left: (K & string)[]): Omit<T, K> {
  const kept = Object.entries(item).filter(([key]) => !(left as readonly string[]).includes(key));
  return Object.fromEntries(kept) as Omit<T, K>;
}

/** `items` with the one at `from` moved to `to`. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/**
 * One entry of a list, with buttons to move it or take it out. An entry of
 * several boxes says what it holds on one line, `summary`, until someone
 * asks to change it; one box or two show at once, beside the buttons.
 */
function Entry({
  name,
  index,
  last,
  summary,
  startOpen = false,
  wrong = false,
  onMove,
  onRemove,
  children,
}: {
  /** What the buttons say it is, such as "Applied". */
  name: string;
  index: number;
  last: boolean;
  summary?: string;
  /** Open from the start, as one just added is. */
  startOpen?: boolean;
  /** One of its boxes has an error, so it is open whatever anyone pressed. */
  wrong?: boolean;
  onMove: (to: number) => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const [asked, setAsked] = useState(startOpen);
  const said = name.trim() === '' ? `entry ${String(index + 1)}` : name;
  const open = summary === undefined || asked || wrong;
  const buttons = (
    <div className="flex flex-wrap items-center gap-2">
      {summary !== undefined && (
        <Button
          aria-expanded={open}
          onClick={() => {
            setAsked(!open);
          }}
        >
          {open ? 'Done' : 'Change'} <span className="sr-only">{said}</span>
        </Button>
      )}
      {index > 0 && (
        <Button
          onClick={() => {
            onMove(index - 1);
          }}
        >
          Move up <span className="sr-only">{said}</span>
        </Button>
      )}
      {!last && (
        <Button
          onClick={() => {
            onMove(index + 1);
          }}
        >
          Move down <span className="sr-only">{said}</span>
        </Button>
      )}
      <Button onClick={onRemove}>
        Take out <span className="sr-only">{said}</span>
      </Button>
    </div>
  );
  if (summary === undefined) {
    return (
      <li className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 py-4">
        {children}
        {buttons}
      </li>
    );
  }
  return (
    <li className="flex flex-col gap-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="flex min-w-0 flex-col">
          <span className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {name.trim() === '' ? 'New, with no name yet' : name}
          </span>
          <span className="text-sm text-muted">{summary}</span>
        </span>
        {buttons}
      </div>
      {open && <div className="flex flex-col gap-4 rounded-lg bg-sunken/60 p-4">{children}</div>}
    </li>
  );
}

/** Whether a box in the entry whose boxes start with `prefix` was refused. */
const wrongIn = (form: Pick<UseSubmit, 'errors'>, prefix: string): boolean =>
  form.errors.some(({ fieldId }) => fieldId.startsWith(prefix));

type StageDraft = Kept<SettingsInput['stages'][number]> & { readonly people: number };
type RequirementDraft = Kept<
  Omit<SettingsInput['requirements'][number], 'levels' | 'quantity' | 'validMonths'>
> & {
  readonly levels: string;
  readonly quantity: string;
  readonly validMonths: string;
  readonly roles: number;
};
type ItemDraft = Kept<Omit<SettingsInput['lists'][number], 'rateMinor'>> & {
  readonly rate: unknown;
};

interface Draft {
  rules: {
    intro: string;
    hoursNeedConfirming: boolean;
    cancelNoticeHours: string;
    remindDays: string;
    takesExpenses: boolean;
  };
  stages: readonly StageDraft[];
  requirements: readonly RequirementDraft[];
  lists: readonly ItemDraft[];
}

/** "Active: volunteering now. Warns if something is missing. 42 people here now." */
const stageSummary = ({ kind, gate, people }: StageDraft): string =>
  [
    kindHelp[kind],
    ...(gate === 'none' ? [] : [gateSaid[gate]]),
    ...(people === 0 ? [] : [`${counted(people, 'person', 'people')} here now`]),
  ].join('. ') + '.';

/** "Check. Good for 36 months. 2 roles ask for it." */
const requirementSummary = ({ kind, quantity, validMonths, roles }: RequirementDraft): string =>
  [
    requirementKindWords[kind],
    ...(quantity.trim() === '1' || quantity.trim() === '' ? [] : [`${quantity} needed`]),
    ...(validMonths.trim() === '' ? [] : [`Good for ${validMonths} months`]),
    ...(roles === 0
      ? ['No role asks for it']
      : [`${counted(roles, 'role asks', 'roles ask')} for it`]),
  ].join('. ') + '.';

const draftOf = (settings: Settings): Draft => ({
  rules: {
    ...settings.rules,
    cancelNoticeHours: String(settings.rules.cancelNoticeHours),
    remindDays: String(settings.rules.remindDays),
  },
  stages: settings.stages.map(keep),
  requirements: settings.requirements.map((item) =>
    keep({
      ...item,
      levels: item.levels.join('\n'),
      quantity: String(item.quantity),
      validMonths: item.validMonths === null ? '' : String(item.validMonths),
    }),
  ),
  lists: settings.lists.map(({ rateMinor, ...item }) =>
    keep({
      ...item,
      rate: rateMinor === null ? null : { amountMinor: rateMinor, currency: settings.currency },
    }),
  ),
});

/** What was typed as a number, for the API to check: empty and words are refused there. */
const typedNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

function inputOf(draft: Draft): SettingsInput {
  return {
    rules: {
      ...draft.rules,
      cancelNoticeHours: typedNumber(draft.rules.cancelNoticeHours),
      remindDays: typedNumber(draft.rules.remindDays),
    },
    stages: draft.stages.map((stage) => send(stage, 'key', 'people')),
    requirements: draft.requirements.map((item) => ({
      ...send(item, 'key', 'roles'),
      levels: item.levels
        .split('\n')
        .map((level) => level.trim())
        .filter((level) => level !== ''),
      quantity: typedNumber(item.quantity),
      validMonths: item.validMonths.trim() === '' ? null : typedNumber(item.validMonths),
    })),
    lists: draft.lists.map(({ rate, ...item }) => ({
      ...send(item, 'key'),
      rateMinor:
        typeof rate === 'object' && rate !== null && 'amountMinor' in rate
          ? Number(rate.amountMinor)
          : null,
    })),
  };
}

const fieldsOf = (draft: Draft): string[] => [
  'rules-intro',
  'rules-cancelNoticeHours',
  'rules-remindDays',
  'stages',
  ...draft.stages.flatMap((_, index) =>
    ['name', 'kind', 'gate', 'portalWords'].map((name) => `stages-${String(index)}-${name}`),
  ),
  ...draft.requirements.flatMap((_, index) =>
    ['name', 'kind', 'quantity', 'validMonths', 'levels', 'guidance'].map(
      (name) => `requirements-${String(index)}-${name}`,
    ),
  ),
  ...draft.lists.flatMap((_, index) =>
    ['name', 'unit', 'rateMinor'].map((name) => `lists-${String(index)}-${name}`),
  ),
];

function Form({
  settings,
  onSaved,
}: {
  settings: Settings;
  onSaved: (settings: Settings) => void;
}) {
  const [initial] = useState(() => draftOf(settings));
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const form = useSubmit(
    fieldsOf(draft),
    // A level's own error shows beside the box they are all typed in.
    naming(
      (field) => pathField(field).replace(/-levels-\d+$/, '-levels'),
      async () => {
        const saved = await call(saveVolunteerSettings, { body: inputOf(draft) });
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
  const requirement = (index: number, change: Partial<RequirementDraft>) => {
    setDraft({
      ...draft,
      requirements: draft.requirements.map((item, at) =>
        at === index ? { ...item, ...change } : item,
      ),
    });
  };
  const item = (index: number, change: Partial<ItemDraft>) => {
    setDraft({
      ...draft,
      lists: draft.lists.map((each, at) => (at === index ? { ...each, ...change } : each)),
    });
  };
  const without = <T,>(items: readonly T[], index: number) => items.filter((_, at) => at !== index);

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-4xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Rules">
        <div className="flex flex-col gap-5">
          <AreaField
            form={form}
            id="rules-intro"
            label="Welcome on the portal (optional)"
            hint="Anyone reads this above your open roles."
            value={draft.rules.intro}
            onChange={(intro) => {
              rule({ intro });
            }}
          />
          <div className="flex flex-col gap-2">
            <Checkbox
              label="A member of staff confirms the hours volunteers log"
              checked={draft.rules.hoursNeedConfirming}
              onCheckedChange={(hoursNeedConfirming) => {
                rule({ hoursNeedConfirming });
              }}
            />
            <Checkbox
              label="Volunteers can claim expenses"
              checked={draft.rules.takesExpenses}
              onCheckedChange={(takesExpenses) => {
                rule({ takesExpenses });
              }}
            />
          </div>
          <TextField
            form={form}
            id="rules-cancelNoticeHours"
            type="number"
            label="Hours’ notice to give up a shift on the portal"
            hint="Closer than this, people are asked to contact you. 0 lets them give it up until it starts."
            value={draft.rules.cancelNoticeHours}
            onChange={(cancelNoticeHours) => {
              rule({ cancelNoticeHours });
            }}
          />
          <TextField
            form={form}
            id="rules-remindDays"
            type="number"
            label="Days before a check or training lapses to remind staff"
            value={draft.rules.remindDays}
            onChange={(remindDays) => {
              rule({ remindDays });
            }}
          />
        </div>
      </Panel>
      <Panel title="Stages, from first contact to leaving">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            In the order people usually go through them. You need at least one for applying, one for
            active and one for ended. Someone new starts at the first applying stage.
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
                        const kind = stageKinds.find((known) => known === value);
                        if (kind !== undefined) stage(index, { kind });
                      }}
                      options={stageKinds.map((value) => ({ value, label: kindHelp[value] }))}
                    />
                  </div>
                  <ChoiceField
                    form={form}
                    id={box('gate')}
                    label="If something the role asks for is missing"
                    none={null}
                    value={each.gate}
                    onChange={(value) => {
                      const gate = stageGates.find((known) => known === value);
                      if (gate !== undefined) stage(index, { gate });
                    }}
                    options={stageGates.map((value) => ({ value, label: gateWords[value] }))}
                  />
                  <TextField
                    form={form}
                    id={box('portalWords')}
                    label="What they read on the portal (optional)"
                    hint={`Empty shows “${each.name === '' ? stageKindWords[each.kind] : each.name}”.`}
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
                        kind: 'applying' as const,
                        gate: 'none' as const,
                        portalWords: '',
                        people: 0,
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
      <Panel title="References, checks and training you ask for">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            Each role picks which of these it needs. Fairfold records that something was seen, by
            whom, its date and level. It does not carry out checks, and it never keeps a certificate
            or what it says.
          </p>
          <ol className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden">
            {draft.requirements.map((each, index) => {
              const box = (name: string) => `requirements-${String(index)}-${name}`;
              return (
                <Entry
                  key={each.key}
                  name={each.name}
                  index={index}
                  last={index === draft.requirements.length - 1}
                  summary={requirementSummary(each)}
                  startOpen={each.id === null}
                  wrong={wrongIn(form, box(''))}
                  onMove={(to) => {
                    setDraft({ ...draft, requirements: moved(draft.requirements, index, to) });
                  }}
                  onRemove={() => {
                    setDraft({ ...draft, requirements: without(draft.requirements, index) });
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      form={form}
                      id={box('name')}
                      label="Name"
                      value={each.name}
                      onChange={(name) => {
                        requirement(index, { name });
                      }}
                    />
                    <ChoiceField
                      form={form}
                      id={box('kind')}
                      label="Kind"
                      none={null}
                      value={each.kind}
                      onChange={(value) => {
                        const kind = requirementKinds.find((known) => known === value);
                        if (kind !== undefined) requirement(index, { kind });
                      }}
                      options={requirementKinds.map((value) => ({
                        value,
                        label: requirementKindWords[value],
                      }))}
                    />
                    <TextField
                      form={form}
                      id={box('quantity')}
                      type="number"
                      label="How many are needed"
                      value={each.quantity}
                      onChange={(quantity) => {
                        requirement(index, { quantity });
                      }}
                    />
                    <TextField
                      form={form}
                      id={box('validMonths')}
                      type="number"
                      label="Months it stays good for (optional)"
                      hint="Empty means it does not lapse."
                      value={each.validMonths}
                      onChange={(validMonths) => {
                        requirement(index, { validMonths });
                      }}
                    />
                  </div>
                  <AreaField
                    form={form}
                    id={box('levels')}
                    label="Levels (optional)"
                    hint={`One on each line, up to ${String(MAX_LEVELS)}, such as Basic and Enhanced.`}
                    rows={3}
                    value={each.levels}
                    onChange={(levels) => {
                      requirement(index, { levels });
                    }}
                  />
                  <AreaField
                    form={form}
                    id={box('guidance')}
                    label="Guidance (optional)"
                    hint="What staff should look for and what a volunteer should bring. Both read it."
                    rows={3}
                    value={each.guidance}
                    onChange={(guidance) => {
                      requirement(index, { guidance });
                    }}
                  />
                </Entry>
              );
            })}
          </ol>
          {draft.requirements.length < MAX_REQUIREMENTS && (
            <div>
              <Button
                onClick={() => {
                  setDraft({
                    ...draft,
                    requirements: [
                      ...draft.requirements,
                      keep({
                        id: null,
                        name: '',
                        kind: 'check' as const,
                        guidance: '',
                        levels: '',
                        quantity: '1',
                        validMonths: '',
                        roles: 0,
                      }),
                    ],
                  });
                }}
              >
                Add something to ask for
              </Button>
            </div>
          )}
        </div>
      </Panel>
      {(['expense_kind', 'leaving_reason', 'thanks_kind'] as const).map((list) => {
        const own = draft.lists.flatMap((each, index) =>
          each.list === list ? [{ each, index }] : [],
        );
        const words = listWords[list];
        return (
          <Panel key={list} title={words.title}>
            <div className="flex flex-col gap-4">
              <p className="max-w-prose text-body text-muted">{words.about}</p>
              <ol className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden">
                {own.map(({ each, index }, place) => {
                  const box = (name: string) => `lists-${String(index)}-${name}`;
                  return (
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
                      <div className="flex min-w-0 flex-wrap gap-4">
                        <TextField
                          form={form}
                          id={box('name')}
                          label="Name"
                          value={each.name}
                          onChange={(name) => {
                            item(index, { name });
                          }}
                        />
                        {list === 'expense_kind' && (
                          <>
                            <TextField
                              form={form}
                              id={box('unit')}
                              label="Unit (optional)"
                              value={each.unit}
                              onChange={(unit) => {
                                item(index, { unit });
                              }}
                            />
                            <FormField
                              id={box('rateMinor')}
                              label="Rate for one (optional)"
                              error={form.errorFor(box('rateMinor'))}
                            >
                              <CurrencyInput
                                currency={settings.currency}
                                value={each.rate}
                                onChange={(rate) => {
                                  item(index, { rate });
                                }}
                              />
                            </FormField>
                          </>
                        )}
                      </div>
                    </Entry>
                  );
                })}
              </ol>
              {draft.lists.length < MAX_LIST_ITEMS && (
                <div>
                  <Button
                    onClick={() => {
                      setDraft({
                        ...draft,
                        lists: [
                          ...draft.lists,
                          keep({ id: null, list, name: '', unit: '', rate: null }),
                        ],
                      });
                    }}
                  >
                    {`Add ${/^[aeiou]/.test(words.one) ? 'an' : 'a'} ${words.one}`}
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
            title="Set volunteering up first"
            action={<LinkButton to={VOLUNTEERS_PATH}>Go to the overview</LinkButton>}
          >
            <p>Start from the suggested stages, checks and lists, then change them here.</p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="volunteers.settings.manage" title="Settings">
      <PageHeader
        title="Volunteering settings"
        description="Your stages, what you ask people for, your lists and your rules. Taking something out keeps the history of it."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
