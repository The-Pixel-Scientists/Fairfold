// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation runs its membership: when terms start and end, its
// grades and prices, the directory, professional development and its own
// lists. Whatever is taken out keeps its history.

import { call } from '@pixel-scientists/domain/api';
import { dateFormatOf, editableNumber } from '@pixel-scientists/domain/platform';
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
import type { UseSubmit } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  ConfirmDialog,
  counted,
  Entry,
  inCurrency,
  keep,
  keepingOthers,
  LinkButton,
  minorOf,
  MoneyField,
  moved,
  named,
  naming,
  OwnLists,
  pathField,
  send,
  TextField,
  typedNumber,
  useAskBeforeClearing,
  without,
  wrongIn,
} from '@pixel-scientists/ui/tool';
import type { Kept } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import {
  directoryKinds,
  formatGradePrice,
  gradeKinds,
  keepingQuerySchema,
  listNames,
  MAX_GRADES,
  MAX_LIST_ITEMS,
  membershipMessages,
  saveMembershipSettings,
  yearKinds,
} from '../contracts/index.ts';
import type {
  DirectoryKind,
  GradeInput,
  GradeKind,
  ListName,
  Rules,
  Settings,
  SettingsInput,
} from '../contracts/index.ts';
import { countToClear, loadSettings } from './loaders.ts';
import { Gate } from './Page.tsx';
import { MEMBERSHIP_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';

const yearWords: Readonly<Record<Rules['yearKind'], string>> = {
  joined: 'Each member’s term runs from the day they joined',
  fixed: 'Everyone renews on the same date',
};

const whoWords: Readonly<Record<GradeKind, string>> = {
  person: 'People',
  organisation: 'Organisations',
  either: 'People and organisations',
};

const directoryWords: Readonly<Record<DirectoryKind, string>> = {
  off: 'Nobody: there is no directory',
  members: 'Members whose membership is up to date',
  anyone: 'Anyone, on your public pages',
};

const listWords: Readonly<Record<ListName, { title: string; about: string; add: string }>> = {
  leaving_reason: {
    title: 'Reasons for leaving',
    about: 'Members and staff choose one, and the figures count them.',
    add: 'Add a reason for leaving',
  },
  payment_method: {
    title: 'Ways to pay',
    about: 'What staff record a payment as. Fairfold does not take the money.',
    add: 'Add a way to pay',
  },
  write_off_reason: {
    title: 'Reasons for writing off',
    about: 'Staff choose one when they stop asking for an amount.',
    add: 'Add a reason for writing off',
  },
  activity_kind: {
    title: 'Kinds of development',
    about: 'Members choose one for each thing they log.',
    add: 'Add a kind of development',
  },
  interest: {
    title: 'Interests in the directory',
    about: 'Members tick theirs, and anyone searching the directory finds members by them.',
    add: 'Add an interest',
  },
};

const ownLists = listNames.map((list) => ({ list, ...listWords[list] }));

const months = Array.from({ length: 12 }, (_, at) => ({
  value: String(at + 1),
  label: dateFormatOf({ month: 'long', timeZone: 'UTC' }).format(Date.UTC(2000, at, 1)),
}));

/** The rules someone types as numbers, kept as they typed them. */
type Typed =
  | 'yearMonth'
  | 'payDays'
  | 'renewDays'
  | 'remindBefore'
  | 'remindAfter'
  | 'graceDays'
  | 'nextNumber'
  | 'developmentMonth'
  | 'keepYears';

type RulesDraft = Omit<Rules, Typed> & Readonly<Record<Typed, string>>;

type GradeDraft = Kept<
  Omit<GradeInput, 'priceMinor' | 'joiningMinor' | 'months' | 'developmentTarget'>
> & {
  readonly price: unknown;
  readonly joining: unknown;
  readonly months: string;
  readonly developmentTarget: string;
  readonly members: number;
};

type ItemDraft = Kept<SettingsInput['lists'][number]>;

interface Draft {
  rules: RulesDraft;
  grades: readonly GradeDraft[];
  lists: readonly ItemDraft[];
}

const draftOf = ({ rules, grades, lists, currency }: Settings): Draft => ({
  rules: {
    ...rules,
    yearMonth: String(rules.yearMonth),
    payDays: String(rules.payDays),
    renewDays: String(rules.renewDays),
    remindBefore: rules.remindBefore.join(', '),
    remindAfter: rules.remindAfter.join(', '),
    graceDays: String(rules.graceDays),
    nextNumber: String(rules.nextNumber),
    developmentMonth: String(rules.developmentMonth),
    keepYears: rules.keepYears === null ? '' : String(rules.keepYears),
  },
  grades: grades.map(({ priceMinor, joiningMinor, developmentTarget, ...grade }) =>
    keep({
      ...grade,
      price: inCurrency(priceMinor, currency),
      joining: inCurrency(joiningMinor, currency),
      months: grade.months === null ? '' : String(grade.months),
      developmentTarget: developmentTarget === null ? '' : editableNumber(developmentTarget),
    }),
  ),
  lists: lists.map(keep),
});

/** "14, 7" as numbers. Anything that is not one is refused by the API, beside the box. */
const typedDays = (text: string): number[] =>
  text
    .split(/[\s,]+/)
    .filter((part) => part !== '')
    .map(Number);

const typedOrNull = (text: string): number | null =>
  text.trim() === '' ? null : typedNumber(text);

/** Whose writing so many years would clear. The save itself refuses a number out of range. */
async function findToClear(years: number) {
  if (!keepingQuerySchema.safeParse({ years }).success) return null;
  const found = await countToClear(years);
  return found.members === 0 ? null : found;
}

const inputOf = ({ rules, grades, lists }: Draft): SettingsInput => ({
  rules: {
    ...rules,
    yearMonth: typedNumber(rules.yearMonth),
    payDays: typedNumber(rules.payDays),
    renewDays: typedNumber(rules.renewDays),
    remindBefore: typedDays(rules.remindBefore),
    remindAfter: typedDays(rules.remindAfter),
    graceDays: typedNumber(rules.graceDays),
    nextNumber: typedNumber(rules.nextNumber),
    developmentMonth: typedNumber(rules.developmentMonth),
    keepYears: typedOrNull(rules.keepYears),
  },
  grades: grades.map((grade, index) => {
    const price = (field: string, value: unknown) =>
      minorOf(`grades-${String(index)}-${field}`, value, membershipMessages.money) ?? 0;
    return {
      ...send(grade, 'key', 'members', 'price', 'joining'),
      priceMinor: price('priceMinor', grade.price),
      joiningMinor: price('joiningMinor', grade.joining),
      months: typedOrNull(grade.months),
      developmentTarget: typedOrNull(grade.developmentTarget),
    };
  }),
  lists: lists.map((item) => send(item, 'key')),
});

const ruleFields = [
  'intro',
  'payWords',
  'yearKind',
  'yearMonth',
  'numberPrefix',
  'nextNumber',
  'payDays',
  'renewDays',
  'remindBefore',
  'graceDays',
  'remindAfter',
  'directory',
  'developmentUnit',
  'developmentMonth',
  'keepYears',
  'certificateWords',
  'certificateSigner',
] as const;

const gradeFields = [
  'name',
  'who',
  'summary',
  'priceMinor',
  'joiningMinor',
  'months',
  'criteria',
  'formId',
  'postNominals',
  'developmentTarget',
] as const;

/** Keeps what a colleague has changed since the page was opened. */
const save = keepingOthers<Settings, SettingsInput>({
  load: loadSettings,
  input: (settings) => inputOf(draftOf(settings)),
  send: (body, options) => call(saveMembershipSettings, { body }, options),
});

const fieldsOf = (draft: Draft): string[] => [
  ...ruleFields.map((name) => `rules-${name}`),
  'grades',
  ...draft.grades.flatMap((_, index) =>
    gradeFields.map((name) => `grades-${String(index)}-${name}`),
  ),
  ...draft.lists.map((_, index) => `lists-${String(index)}-name`),
];

type Form = Pick<UseSubmit, 'errorFor' | 'errors'>;

interface RulesProps {
  form: Form;
  rules: RulesDraft;
  change: (next: Partial<RulesDraft>) => void;
}

function TermRules({ form, rules, change }: RulesProps) {
  return (
    <Panel title="When a term starts and ends">
      <div className="flex flex-col gap-5">
        <ChoiceField
          form={form}
          id="rules-yearKind"
          label="The membership year"
          none={null}
          value={rules.yearKind}
          onChange={(value) => {
            change({ yearKind: yearKinds.find((kind) => kind === value) ?? 'joined' });
          }}
          options={yearKinds.map((value) => ({ value, label: yearWords[value] }))}
        />
        {rules.yearKind === 'fixed' && (
          <>
            <ChoiceField
              form={form}
              id="rules-yearMonth"
              label="Starts on the first of"
              none={null}
              value={rules.yearMonth}
              onChange={(yearMonth) => {
                change({ yearMonth });
              }}
              options={months}
            />
            <Checkbox
              label="Someone who joins part way through pays only for the months left"
              checked={rules.partYear}
              onCheckedChange={(partYear) => {
                change({ partYear });
              }}
            />
          </>
        )}
        <Checkbox
          label="A new member’s first term starts only once they have paid"
          checked={rules.startsWhenPaid}
          onCheckedChange={(startsWhenPaid) => {
            change({ startsWhenPaid });
          }}
        />
        <Checkbox
          label="Someone else approves each application"
          checked={rules.needsApproval}
          onCheckedChange={(needsApproval) => {
            change({ needsApproval });
          }}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            form={form}
            id="rules-numberPrefix"
            label="Member numbers start with (optional)"
            value={rules.numberPrefix}
            onChange={(numberPrefix) => {
              change({ numberPrefix });
            }}
          />
          <TextField
            form={form}
            id="rules-nextNumber"
            type="number"
            label="The next number"
            value={rules.nextNumber}
            onChange={(nextNumber) => {
              change({ nextNumber });
            }}
          />
        </div>
      </div>
    </Panel>
  );
}

function MoneyRules({ form, rules, change }: RulesProps) {
  const days = (id: Typed, label: string, hint?: string) => (
    <TextField
      form={form}
      id={`rules-${id}`}
      type="number"
      label={label}
      {...(hint === undefined ? {} : { hint })}
      value={rules[id]}
      onChange={(value) => {
        change({ [id]: value });
      }}
    />
  );
  return (
    <Panel title="Asking people to pay and to renew">
      <div className="flex flex-col gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          {days('payDays', 'Days someone has to pay')}
          {days(
            'renewDays',
            'Days before a term ends to ask for the next',
            'Fairfold asks by itself, and members can renew on the portal from then.',
          )}
          {days(
            'graceDays',
            'Days after a term ends to renew',
            'They keep what members get until then. After that they wait for you to decide.',
          )}
        </div>
        <Checkbox
          label="Email members when there is something to pay or read"
          checked={rules.emailsMembers}
          onCheckedChange={(emailsMembers) => {
            change({ emailsMembers });
          }}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            form={form}
            id="rules-remindBefore"
            label="Remind them this many days before it ends"
            hint="Up to 5 numbers, such as 14, 7. Empty for none."
            value={rules.remindBefore}
            onChange={(remindBefore) => {
              change({ remindBefore });
            }}
          />
          <TextField
            form={form}
            id="rules-remindAfter"
            label="And this many days after"
            hint="Up to 5 numbers. Reminders stop once they renew or leave."
            value={rules.remindAfter}
            onChange={(remindAfter) => {
              change({ remindAfter });
            }}
          />
        </div>
        <AreaField
          form={form}
          id="rules-payWords"
          label="How to pay (optional)"
          hint="Members read this beside what they owe, such as your account number and what to put as the reference."
          value={rules.payWords}
          onChange={(payWords) => {
            change({ payWords });
          }}
        />
      </div>
    </Panel>
  );
}

function PortalRules({ form, rules, change }: RulesProps) {
  return (
    <Panel title="What people see">
      <div className="flex flex-col gap-5">
        <AreaField
          form={form}
          id="rules-intro"
          label="Welcome on the portal (optional)"
          hint="Anyone reads this above the grades they can join."
          value={rules.intro}
          onChange={(intro) => {
            change({ intro });
          }}
        />
        <ChoiceField
          form={form}
          id="rules-directory"
          label="Who can look through the directory"
          hint="It holds only members who choose to be in it, and only what each writes there."
          none={null}
          value={rules.directory}
          onChange={(value) => {
            change({ directory: directoryKinds.find((kind) => kind === value) ?? 'off' });
          }}
          options={directoryKinds.map((value) => ({ value, label: directoryWords[value] }))}
        />
      </div>
    </Panel>
  );
}

function DevelopmentRules({ form, rules, change }: RulesProps) {
  return (
    <Panel title="Professional development">
      <div id="rules-development" tabIndex={-1} className="flex flex-col gap-5">
        <Checkbox
          label="Members plan and log their professional development here"
          checked={rules.development}
          onCheckedChange={(development) => {
            change({ development });
          }}
        />
        {rules.development && (
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              form={form}
              id="rules-developmentUnit"
              label="What it is counted in"
              hint="Such as hours or points. Each grade sets its own target."
              value={rules.developmentUnit}
              onChange={(developmentUnit) => {
                change({ developmentUnit });
              }}
            />
            <ChoiceField
              form={form}
              id="rules-developmentMonth"
              label="The year starts on the first of"
              none={null}
              value={rules.developmentMonth}
              onChange={(developmentMonth) => {
                change({ developmentMonth });
              }}
              options={months}
            />
          </div>
        )}
      </div>
    </Panel>
  );
}

function CertificateRules({ form, rules, change }: RulesProps) {
  return (
    <Panel title="Certificates">
      <div className="flex flex-col gap-5">
        <Checkbox
          label="Members can download a certificate while their membership is running"
          checked={rules.certificates}
          onCheckedChange={(certificates) => {
            change({ certificates });
          }}
        />
        {rules.certificates && (
          <>
            <p className="max-w-prose text-body text-muted">
              It has your name and logo, their name, grade and number, and the days their membership
              runs. It is made as the record stands each time, and we do not keep it.
            </p>
            <TextField
              form={form}
              id="rules-certificateWords"
              label="What else it says (optional)"
              hint="One or two sentences, such as what membership means."
              value={rules.certificateWords}
              onChange={(certificateWords) => {
                change({ certificateWords });
              }}
            />
            <TextField
              form={form}
              id="rules-certificateSigner"
              label="Who it is from (optional)"
              hint="A name and role, such as the chair’s. It is printed, not signed."
              value={rules.certificateSigner}
              onChange={(certificateSigner) => {
                change({ certificateSigner });
              }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

function KeepingRules({ form, rules, change }: RulesProps) {
  return (
    <Panel title="When someone has gone">
      <TextField
        form={form}
        id="rules-keepYears"
        type="number"
        label="Years to keep what a former member wrote (optional)"
        hint="Then their application, plans, development, files, directory entry and your working note go for good. Your register stays: who was a member, their grade, the days and what was paid. Empty keeps it all until they are erased."
        value={rules.keepYears}
        onChange={(keepYears) => {
          change({ keepYears });
        }}
      />
    </Panel>
  );
}

function gradeSummary(grade: GradeDraft, currency: string): string {
  const amount =
    typeof grade.price === 'object' && grade.price !== null && 'amountMinor' in grade.price
      ? Number(grade.price.amountMinor)
      : 0;
  const typed = typedOrNull(grade.months);
  return [
    formatGradePrice({ priceMinor: amount, months: Number.isNaN(typed) ? null : typed }, currency),
    whoWords[grade.who].toLowerCase(),
    grade.open ? 'open to apply for' : 'not open on the portal',
    ...(grade.members === 0 ? [] : [counted(grade.members, 'member', 'members')]),
  ].join(', ');
}

function Grades({
  form,
  grades,
  settings,
  development,
  onChange,
}: {
  form: Form;
  grades: readonly GradeDraft[];
  settings: Settings;
  /** Whether a target means anything. */
  development: boolean;
  onChange: (grades: readonly GradeDraft[]) => void;
}) {
  const { currency, forms } = settings;
  return (
    <Panel title="Grades and prices">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-body text-muted">
          People see them in this order. A new price is what the next term costs: nobody who has
          been asked already is asked again.
        </p>
        <ol
          id="grades"
          tabIndex={-1}
          className="flex flex-col divide-y divide-divider border-y border-divider"
        >
          {grades.map((grade, index) => {
            const box = (name: string) => `grades-${String(index)}-${name}`;
            const change = (next: Partial<GradeDraft>) => {
              onChange(grades.map((each, at) => (at === index ? { ...each, ...next } : each)));
            };
            return (
              <Entry
                key={grade.key}
                name={grade.name}
                index={index}
                last={index === grades.length - 1}
                summary={gradeSummary(grade, currency)}
                startOpen={grade.id === null}
                wrong={wrongIn(form, box(''))}
                onMove={(to) => {
                  onChange(moved(grades, index, to));
                }}
                onRemove={() => {
                  onChange(without(grades, index));
                }}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    form={form}
                    id={box('name')}
                    label="Name"
                    value={grade.name}
                    onChange={(name) => {
                      change({ name });
                    }}
                  />
                  <ChoiceField
                    form={form}
                    id={box('who')}
                    label="Who can hold it"
                    none={null}
                    value={grade.who}
                    onChange={(value) => {
                      change({ who: gradeKinds.find((kind) => kind === value) ?? 'person' });
                    }}
                    options={gradeKinds.map((value) => ({ value, label: whoWords[value] }))}
                  />
                  <MoneyField
                    form={form}
                    id={box('priceMinor')}
                    label="Price of a term"
                    hint="Empty or 0 is free."
                    currency={currency}
                    value={grade.price}
                    onChange={(price) => {
                      change({ price });
                    }}
                  />
                  <TextField
                    form={form}
                    id={box('months')}
                    type="number"
                    label="Months in a term"
                    hint="Empty means for life."
                    value={grade.months}
                    onChange={(next) => {
                      change({ months: next });
                    }}
                  />
                  <MoneyField
                    form={form}
                    id={box('joiningMinor')}
                    label="Joining fee (optional)"
                    hint="Asked once, when they first join."
                    currency={currency}
                    value={grade.joining}
                    onChange={(joining) => {
                      change({ joining });
                    }}
                  />
                  <TextField
                    form={form}
                    id={box('postNominals')}
                    label="Letters after their name (optional)"
                    value={grade.postNominals}
                    onChange={(postNominals) => {
                      change({ postNominals });
                    }}
                  />
                  {development && grade.who !== 'organisation' && (
                    <TextField
                      form={form}
                      id={box('developmentTarget')}
                      type="number"
                      label="Development to log in a year (optional)"
                      hint="Empty means no target."
                      value={grade.developmentTarget}
                      onChange={(developmentTarget) => {
                        change({ developmentTarget });
                      }}
                    />
                  )}
                  <ChoiceField
                    form={form}
                    id={box('formId')}
                    label="Questions when they apply (optional)"
                    hint="A published form from Forms that people answer when signed in."
                    none="No form"
                    value={grade.formId ?? ''}
                    onChange={(value) => {
                      change({ formId: value === '' ? null : value });
                    }}
                    options={named(forms)}
                  />
                </div>
                <TextField
                  form={form}
                  id={box('summary')}
                  label="In one line (optional)"
                  hint="Who it is for and what they get."
                  value={grade.summary}
                  onChange={(summary) => {
                    change({ summary });
                  }}
                />
                <AreaField
                  form={form}
                  id={box('criteria')}
                  label="What someone needs to join (optional)"
                  hint="Applicants read this first, and staff read it beside each application."
                  value={grade.criteria}
                  onChange={(criteria) => {
                    change({ criteria });
                  }}
                />
                <Checkbox
                  label="People can apply for it on the portal"
                  checked={grade.open}
                  onCheckedChange={(open) => {
                    change({ open });
                  }}
                />
              </Entry>
            );
          })}
        </ol>
        {grades.length < MAX_GRADES && (
          <div>
            <Button
              onClick={() => {
                onChange([
                  ...grades,
                  keep({
                    id: null,
                    name: '',
                    who: 'person' as const,
                    summary: '',
                    criteria: '',
                    postNominals: '',
                    open: false,
                    formId: null,
                    price: null,
                    joining: null,
                    months: '12',
                    developmentTarget: '',
                    members: 0,
                  }),
                ]);
              }}
            >
              Add a grade
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

function SettingsForm({
  settings,
  onSaved,
}: {
  settings: Settings;
  onSaved: (next: Settings) => void;
}) {
  const [initial] = useState(() => draftOf(settings));
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const formElement = useRef<HTMLFormElement>(null);
  const clearing = useAskBeforeClearing(formElement, settings.rules.keepYears, findToClear);
  const { asking } = clearing;
  const form = useSubmit(
    fieldsOf(draft),
    // One day's error shows beside the box they are all typed in.
    naming(
      (field) => pathField(field).replace(/^(rules-remind(?:Before|After))-\d+$/, '$1'),
      async () => {
        if (await clearing.mustAsk(typedOrNull(draft.rules.keepYears))) return;
        const saved = await save(settings, inputOf(draft));
        setDone(true);
        onSaved(saved);
      },
    ),
  );
  const { rules } = draft;
  const shared = {
    form,
    rules,
    change: (next: Partial<RulesDraft>) => {
      setDraft({ ...draft, rules: { ...rules, ...next } });
    },
  };
  return (
    <form
      ref={formElement}
      noValidate
      onSubmit={form.onSubmit}
      className="flex max-w-4xl flex-col gap-stack"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Grades
        form={form}
        grades={draft.grades}
        settings={settings}
        development={rules.development}
        onChange={(grades) => {
          setDraft({ ...draft, grades });
        }}
      />
      <TermRules {...shared} />
      <MoneyRules {...shared} />
      <PortalRules {...shared} />
      <DevelopmentRules {...shared} />
      <CertificateRules {...shared} />
      <KeepingRules {...shared} />
      <OwnLists
        form={form}
        lists={ownLists}
        items={draft.lists}
        max={MAX_LIST_ITEMS}
        onChange={(lists) => {
          setDraft({ ...draft, lists });
        }}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
      {asking !== null && (
        <ConfirmDialog
          title={`Clear what ${counted(asking.members, 'former member', 'former members')} wrote?`}
          description={
            <>
              {`${asking.members === 1 ? 'They' : 'All of them'} left, lapsed or were turned away more than ${counted(asking.years, 'year', 'years')} ago. Overnight, what they wrote and your notes about them go from Membership and cannot be brought back. Your register of members stays.`}
              {asking.unsettled > 0 &&
                ` ${asking.unsettled === asking.members ? (asking.members === 1 ? 'They' : 'They all') : `${String(asking.unsettled)} of them`} still ${asking.unsettled === 1 && asking.members !== 1 ? 'owes' : 'owe'} something or ${asking.unsettled === 1 && asking.members !== 1 ? 'has' : 'have'} an application open, and will wait until that is settled.`}
            </>
          }
          submit="Save and clear it"
          tone="danger"
          onClose={clearing.close}
          action={clearing.agree}
        />
      )}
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
            <SettingsForm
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
            title="Set membership up first"
            action={<LinkButton to={MEMBERSHIP_PATH}>Go to the overview</LinkButton>}
          >
            <p>Start from the suggested grades, rules and lists, then change them here.</p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="membership.settings.manage" title="Settings">
      <PageHeader
        title="Membership settings"
        description="Your grades, prices, rules and lists. Taking something out keeps the history of it."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
