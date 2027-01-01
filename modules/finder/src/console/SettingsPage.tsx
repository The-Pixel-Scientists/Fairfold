// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the organisation bids: who signs off, what it looks for, its stages,
// its fit questions and its lists. Anyone who can read bids can see them.
// Only an administrator changes them, as they hold the sign-off rule.

import { regionCodes, regionName } from '@pixel-scientists/atlas/contracts';
import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  Checkbox,
  CheckboxGroup,
  DataTable,
  ErrorSummary,
  PageHeader,
  Panel,
  RadioGroup,
  SummaryList,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { hasChanged, keepingOthers, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addChoice,
  addFitQuestion,
  addStage,
  choiceLists,
  finderMessages,
  orderFitQuestions,
  orderStages,
  signOffRules,
  stageKinds,
  updateChoice,
  updateFitQuestion,
  updateSettings,
  updateStage,
  weights,
} from '../contracts/index.ts';
import type {
  Choice,
  ChoiceList,
  FinderSettings,
  SettingsInput,
  FitQuestion,
  Stage,
  StageKind,
} from '../contracts/index.ts';
import {
  AmountField,
  amounts,
  AreaField,
  SelectField,
  TextField,
  whole,
  wholeOrNone,
  WholeField,
} from './Fields.tsx';
import type { Typed } from './Fields.tsx';
import { loadChoices, loadFitQuestions, loadSettings, loadStages } from './loaders.ts';
import { FormDialog, Gate, None, RowButton, Said } from './Page.tsx';
import { FINDER_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, kindWords, listWords, money, number, weightWords } from './words.ts';

const ruleWords = {
  always: 'Every bid',
  over: 'Bids above an amount',
  never: 'No bid has to be',
} as const satisfies Record<(typeof signOffRules)[number], string>;

const loadEverything = async () => {
  const [
    settings,
    { stages, updatedAt: stagesAt },
    { questions, updatedAt: questionsAt },
    { choices },
  ] = await Promise.all([loadSettings(), loadStages(), loadFitQuestions(), loadChoices()]);
  return { settings, stages, stagesAt, questions, questionsAt, choices };
};

/**
 * The sign-off rule and its amount go together, as either without the other is
 * refused. In a list they are compared whole, not one field at a time.
 */
type SignOff = Pick<SettingsInput, 'signOff' | 'signOffOverMinor'>;
type Rules = Omit<SettingsInput, keyof SignOff> & { readonly signing: readonly [SignOff] };

/** Keeps what a colleague has changed since the page was opened. */
const saveSettings = keepingOthers<FinderSettings, Rules>({
  load: loadSettings,
  input: (settings) => ({
    signing: [{ signOff: settings.signOff, signOffOverMinor: settings.signOffOverMinor }],
    closingDays: settings.closingDays,
    reportDays: settings.reportDays,
    lookingFor: settings.lookingFor,
    lookingIn: settings.lookingIn,
    remindDays: settings.remindDays,
    remindAgainDays: settings.remindAgainDays,
  }),
  send: ({ signing: [signing], ...rules }, options) =>
    call(updateSettings, { body: { ...signing, ...rules } }, options),
});

const draftOf = (settings: FinderSettings) => ({
  signOff: settings.signOff,
  signOffOverMinor: settings.signOffOverMinor as Typed,
  closingDays: String(settings.closingDays),
  reportDays: String(settings.reportDays),
  lookingFor: settings.lookingFor.join('\n'),
  lookingIn: settings.lookingIn,
  remindDays: String(settings.remindDays ?? ''),
  remindAgainDays: String(settings.remindAgainDays ?? ''),
});

function RulesForm({ settings, onSaved }: { settings: FinderSettings; onSaved: () => void }) {
  const { currency } = settings;
  // Saving a list on another tab reads the settings again, but not into this form.
  const [filled, setFilled] = useState(settings);
  const [draft, setDraft] = useState(() => draftOf(settings));
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const form = useSubmit(
    [
      'signOff',
      'signOffOverMinor',
      'closingDays',
      'reportDays',
      'remindDays',
      'remindAgainDays',
      'lookingFor',
      'lookingIn',
    ],
    naming(topField, async () => {
      const saved = await saveSettings(filled, {
        signing: [
          {
            signOff: draft.signOff,
            ...amounts({
              signOffOverMinor: draft.signOff === 'over' ? draft.signOffOverMinor : null,
            }),
          },
        ],
        closingDays: whole(draft.closingDays),
        reportDays: whole(draft.reportDays),
        lookingFor: draft.lookingFor
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== ''),
        lookingIn: draft.lookingIn,
        remindDays: wholeOrNone(draft.remindDays),
        remindAgainDays: wholeOrNone(draft.remindAgainDays),
      });
      setFilled(saved);
      setDraft(draftOf(saved));
      onSaved();
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Signing off">
        <RadioGroup
          id="signOff"
          name="signOff"
          legend="Which bids must be signed off before they are sent"
          hint="Only members whose role signs off bids can do it, and running these settings does not count as one. Nobody signs off a bid they put forward."
          error={form.errorFor('signOff')}
          value={draft.signOff}
          onValueChange={(value) => {
            change({ signOff: signOffRules.find((each) => each === value) ?? draft.signOff });
          }}
          options={signOffRules.map((value) => ({ value, label: ruleWords[value] }))}
        />
        {draft.signOff === 'over' && (
          <AmountField
            id="signOffOverMinor"
            label="Above how much"
            form={form}
            currency={currency}
            value={draft.signOffOverMinor}
            onChange={(signOffOverMinor) => {
              change({ signOffOverMinor });
            }}
          />
        )}
      </Panel>
      <Panel title="What shows as due">
        <WholeField
          id="closingDays"
          label="Days before a fund or bid closes"
          form={form}
          value={draft.closingDays}
          onChange={(closingDays) => {
            change({ closingDays });
          }}
        />
        <WholeField
          id="reportDays"
          label="Days before a report is due"
          form={form}
          value={draft.reportDays}
          onChange={(reportDays) => {
            change({ reportDays });
          }}
        />
      </Panel>
      <Panel title="Reminder emails">
        <p className="max-w-prose text-body text-muted">
          A bid’s owner is emailed before its deadline and, once it is won, before each report is
          due. One more email goes the day after a date is missed.
        </p>
        <WholeField
          id="remindDays"
          label="First email, how many days before"
          hint="Leave it empty to send none."
          optional
          form={form}
          value={draft.remindDays}
          onChange={(remindDays) => {
            change({ remindDays });
          }}
        />
        <WholeField
          id="remindAgainDays"
          label="Second email, how many days before"
          hint="Leave it empty to send only the first."
          optional
          form={form}
          value={draft.remindAgainDays}
          onChange={(remindAgainDays) => {
            change({ remindAgainDays });
          }}
        />
      </Panel>
      <Panel title="What you look for">
        <AreaField
          id="lookingFor"
          label="Words your work goes by"
          hint="One to a line, such as youth work. Find funders looks for published grants that use any of them."
          optional
          form={form}
          value={draft.lookingFor}
          onChange={(lookingFor) => {
            change({ lookingFor });
          }}
        />
        <CheckboxGroup
          id="lookingIn"
          name="lookingIn"
          legend="Where your work happens"
          hint="Leave them all empty for anywhere."
          error={form.errorFor('lookingIn')}
          className="[&>div]:sm:columns-2"
          values={draft.lookingIn}
          onValuesChange={(values) => {
            change({ lookingIn: regionCodes.filter((code) => values.includes(code)) });
          }}
          options={regionCodes.map((value) => ({ value, label: regionName(value) }))}
        />
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

/** When a bid's owner is emailed, in words. */
function remindersIn({ remindDays, remindAgainDays }: FinderSettings): string {
  if (remindDays === null) return 'None sent';
  return `${count(remindDays, 'day')} before a date${
    remindAgainDays === null ? '' : `, again ${count(remindAgainDays, 'day')} before`
  }, and the day after if it is missed`;
}

function RulesShown({ settings }: { settings: FinderSettings }) {
  const { signOff, signOffOverMinor, lookingFor, lookingIn } = settings;
  return (
    <Panel title="How we bid">
      <SummaryList
        items={[
          {
            term: 'Must be signed off',
            value:
              signOff === 'over' && signOffOverMinor !== null
                ? `Bids above ${money(signOffOverMinor, settings.currency)}`
                : ruleWords[signOff],
          },
          {
            term: 'Funds and bids show as due',
            value: `${count(settings.closingDays, 'day')} before`,
          },
          { term: 'Reports show as due', value: `${count(settings.reportDays, 'day')} before` },
          { term: 'Emails to a bid’s owner', value: remindersIn(settings) },
          {
            term: 'Words our work goes by',
            value: lookingFor.length === 0 ? 'None given' : lookingFor.join(', '),
          },
          {
            term: 'Where our work happens',
            value: lookingIn.length === 0 ? 'Anywhere' : lookingIn.map(regionName).join(', '),
          },
        ]}
      />
    </Panel>
  );
}

/** The ids of a list with the one at `from` a place earlier. */
function earlier(items: readonly { id: string }[], from: number): string[] {
  const ids = items.map(({ id }) => id);
  const [moved] = ids.splice(from, 1);
  if (moved !== undefined) ids.splice(from - 1, 0, moved);
  return ids;
}

/** When the list was last changed, as it was read, for a new order of it. */
const openedOn = (updatedAt: string | null) => (updatedAt === null ? {} : { openedAt: updatedAt });

interface ListProps {
  manage: boolean;
  onSaved: (words: string) => void;
}

function StageDialog({
  stage,
  onClose,
  onSaved,
}: {
  stage: Stage | null;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [name, setName] = useState(stage?.name ?? '');
  const [kind, setKind] = useState<StageKind>(stage?.kind ?? 'preparing');
  const [archived, setArchived] = useState(stage?.archived ?? false);
  const opened = useOpened(stage);
  const form = useSubmit(
    ['name', 'kind', 'archived'],
    naming(topField, async () => {
      const body = { name, kind };
      await (stage === null
        ? call(addStage, { body })
        : opened((options) =>
            call(
              updateStage,
              { params: { stageId: stage.id }, body: { ...body, archived } },
              options,
            ),
          ));
      onSaved(stage === null ? 'Stage added.' : 'Stage saved.');
    }),
  );
  const held = stage !== null && stage.bids > 0;
  return (
    <FormDialog
      title={stage === null ? 'Add a stage' : `Change ${stage.name}`}
      submit="Save stage"
      form={form}
      onClose={onClose}
    >
      <TextField id="name" label="Name" form={form} value={name} onChange={setName} />
      {held ? (
        <p className="text-body text-muted">
          It means {kindWords[kind].toLowerCase()}. That stays while {count(stage.bids, 'bid')}{' '}
          {stage.bids === 1 ? 'is' : 'are'} in it.
        </p>
      ) : (
        <SelectField
          id="kind"
          label="What it means"
          hint="This is what the figures and the to-do list go by. The name is yours."
          form={form}
          value={kind}
          onChange={(value) => {
            setKind(stageKinds.find((each) => each === value) ?? kind);
          }}
        >
          {stageKinds.map((value) => (
            <option key={value} value={value}>
              {kindWords[value]}
            </option>
          ))}
        </SelectField>
      )}
      {stage !== null && (
        <Checkbox
          id="archived"
          label="No longer in use, so no bid can move to it"
          checked={archived}
          onCheckedChange={setArchived}
        />
      )}
    </FormDialog>
  );
}

/** What went wrong with an order, as there is no form to say it in. */
function useOrder(onSaved: (words: string) => void) {
  const [problem, setProblem] = useState('');
  return {
    problem,
    move: async (work: () => Promise<unknown>) => {
      setProblem('');
      try {
        await work();
        onSaved('Order saved.');
      } catch (error) {
        // Somebody else has changed the list, so show it as it is now.
        if (hasChanged(error)) onSaved('');
        setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      }
    },
  };
}

function Stages({
  stages,
  updatedAt,
  manage,
  onSaved,
}: ListProps & { stages: readonly Stage[]; updatedAt: string | null }) {
  const [open, setOpen] = useState<{ stage: Stage | null } | null>(null);
  const { problem, move } = useOrder(onSaved);
  const columns: readonly Column<Stage>[] = [
    {
      key: 'name',
      header: 'Stage',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.name}
          {row.archived && <Tag>No longer in use</Tag>}
        </span>
      ),
    },
    { key: 'kind', header: 'What it means', cell: (row) => kindWords[row.kind] },
    { key: 'bids', header: 'Bids in it', align: 'end', cell: (row) => number(row.bids) },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Stage) => (
              <span className="flex gap-3">
                <RowButton
                  about={row.name}
                  onClick={() => {
                    setOpen({ stage: row });
                  }}
                >
                  Edit
                </RowButton>
                {stages.indexOf(row) > 0 && (
                  <RowButton
                    about={row.name}
                    onClick={() =>
                      void move(() =>
                        call(
                          orderStages,
                          { body: { ids: earlier(stages, stages.indexOf(row)) } },
                          openedOn(updatedAt),
                        ),
                      )
                    }
                  >
                    Move up
                  </RowButton>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Stages"
      actions={
        manage && (
          <Button
            onClick={() => {
              setOpen({ stage: null });
            }}
          >
            Add a stage
          </Button>
        )
      }
    >
      <Said notice="" problem={problem} />
      <DataTable
        caption="Every stage a bid can be in"
        captionHidden
        columns={columns}
        rows={stages}
        rowKey={(row) => row.id}
        empty="None yet. The overview offers the usual ones."
      />
      {open !== null && (
        <StageDialog
          stage={open.stage}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(words) => {
            setOpen(null);
            onSaved(words);
          }}
        />
      )}
    </Panel>
  );
}

function QuestionDialog({
  question,
  onClose,
  onSaved,
}: {
  question: FitQuestion | null;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [draft, setDraft] = useState({
    question: question?.question ?? '',
    guidance: question?.guidance ?? '',
    weight: String(question?.weight ?? 2),
    must: question?.must ?? false,
    archived: question?.archived ?? false,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(question);
  const form = useSubmit(
    ['question', 'guidance', 'weight'],
    naming(topField, async () => {
      const { archived, weight, ...rest } = draft;
      const body = { ...rest, weight: whole(weight) };
      await (question === null
        ? call(addFitQuestion, { body })
        : opened((options) =>
            call(
              updateFitQuestion,
              { params: { fitQuestionId: question.id }, body: { ...body, archived } },
              options,
            ),
          ));
      onSaved(question === null ? 'Question added.' : 'Question saved.');
    }),
  );
  return (
    <FormDialog
      title={question === null ? 'Add a fit question' : 'Change a fit question'}
      submit="Save question"
      form={form}
      onClose={onClose}
    >
      <TextField
        id="question"
        label="Question"
        hint="Word it so that yes means the fund suits you."
        form={form}
        value={draft.question}
        onChange={(value) => {
          change({ question: value });
        }}
      />
      <AreaField
        id="guidance"
        label="Guidance"
        optional
        rows={3}
        form={form}
        value={draft.guidance}
        onChange={(guidance) => {
          change({ guidance });
        }}
      />
      <SelectField
        id="weight"
        label="How much it counts"
        form={form}
        value={draft.weight}
        onChange={(weight) => {
          change({ weight });
        }}
      >
        {weights.map((value) => (
          <option key={value} value={value}>
            {weightWords[value - 1]}
          </option>
        ))}
      </SelectField>
      <Checkbox
        label="A no rules the fund out"
        checked={draft.must}
        onCheckedChange={(must) => {
          change({ must });
        }}
      />
      {question !== null && (
        <Checkbox
          label="No longer asked"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            change({ archived });
          }}
        />
      )}
    </FormDialog>
  );
}

function Questions({
  questions,
  updatedAt,
  manage,
  onSaved,
}: ListProps & { questions: readonly FitQuestion[]; updatedAt: string | null }) {
  const [open, setOpen] = useState<{ question: FitQuestion | null } | null>(null);
  const { problem, move } = useOrder(onSaved);
  const columns: readonly Column<FitQuestion>[] = [
    {
      key: 'question',
      header: 'Question',
      rowHeader: true,
      cell: (row) => (
        <span className="flex max-w-xl min-w-48 flex-col gap-1 wrap-anywhere whitespace-normal">
          <span className="flex flex-wrap items-center gap-2">
            {row.question}
            {row.must && <Tag tone="warning">A no rules it out</Tag>}
            {row.archived && <Tag>No longer asked</Tag>}
          </span>
          {row.guidance !== null && (
            <span className="text-sm font-normal text-muted">{row.guidance}</span>
          )}
        </span>
      ),
    },
    { key: 'weight', header: 'Counts', cell: (row) => weightWords[row.weight - 1] },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: FitQuestion) => (
              <span className="flex gap-3">
                <RowButton
                  about={row.question}
                  onClick={() => {
                    setOpen({ question: row });
                  }}
                >
                  Edit
                </RowButton>
                {questions.indexOf(row) > 0 && (
                  <RowButton
                    about={row.question}
                    onClick={() =>
                      void move(() =>
                        call(
                          orderFitQuestions,
                          { body: { ids: earlier(questions, questions.indexOf(row)) } },
                          openedOn(updatedAt),
                        ),
                      )
                    }
                  >
                    Move up
                  </RowButton>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Fit questions"
      actions={
        manage && (
          <Button
            onClick={() => {
              setOpen({ question: null });
            }}
          >
            Add a question
          </Button>
        )
      }
    >
      <Said notice="" problem={problem} />
      <DataTable
        caption="What a fit check asks"
        captionHidden
        columns={columns}
        rows={questions}
        rowKey={(row) => row.id}
        empty="None yet. The overview offers the usual ones."
      />
      {open !== null && (
        <QuestionDialog
          question={open.question}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(words) => {
            setOpen(null);
            onSaved(words);
          }}
        />
      )}
    </Panel>
  );
}

function ChoiceDialog({
  list,
  choice,
  onClose,
  onSaved,
}: {
  list: ChoiceList;
  choice: Choice | null;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [name, setName] = useState(choice?.name ?? '');
  const [archived, setArchived] = useState(choice?.archived ?? false);
  const { one } = listWords[list];
  const opened = useOpened(choice);
  const form = useSubmit(
    ['name'],
    naming(topField, async () => {
      if (name.trim() === '') refuse([{ field: 'body.name', message: finderMessages.name }]);
      await (choice === null
        ? call(addChoice, { body: { list, name } })
        : opened((options) =>
            call(
              updateChoice,
              { params: { choiceId: choice.id }, body: { name, archived } },
              options,
            ),
          ));
      onSaved(choice === null ? `Added the ${one}.` : `Saved the ${one}.`);
    }),
  );
  return (
    <FormDialog
      title={choice === null ? `Add a ${one}` : `Change ${choice.name}`}
      submit={`Save ${one}`}
      form={form}
      onClose={onClose}
    >
      <TextField id="name" label="Name" form={form} value={name} onChange={setName} />
      {choice !== null && (
        <Checkbox
          label="No longer in use, so nobody can choose it"
          checked={archived}
          onCheckedChange={setArchived}
        />
      )}
    </FormDialog>
  );
}

function Lists({ choices, manage, onSaved }: ListProps & { choices: readonly Choice[] }) {
  const [open, setOpen] = useState<{ list: ChoiceList; choice: Choice | null } | null>(null);
  return (
    <div className="grid items-start gap-stack xl:grid-cols-3">
      {choiceLists.map((list) => {
        const { title, one } = listWords[list];
        const items = choices.filter((choice) => choice.list === list);
        return (
          <Panel
            key={list}
            title={title}
            actions={
              manage && (
                <Button
                  onClick={() => {
                    setOpen({ list, choice: null });
                  }}
                >
                  Add a {one}
                </Button>
              )
            }
          >
            {items.length === 0 ? (
              <None words="None yet" />
            ) : (
              <ul role="list" className="flex flex-col divide-y divide-divider">
                {items.map((choice) => (
                  <li
                    key={choice.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-body text-ink"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      {choice.name}
                      {choice.archived && <Tag>No longer in use</Tag>}
                    </span>
                    {manage && (
                      <RowButton
                        about={choice.name}
                        onClick={() => {
                          setOpen({ list, choice });
                        }}
                      >
                        Edit
                      </RowButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        );
      })}
      {open !== null && (
        <ChoiceDialog
          {...open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(words) => {
            setOpen(null);
            onSaved(words);
          }}
        />
      )}
    </div>
  );
}

type Everything = Awaited<ReturnType<typeof loadEverything>>;

/** Holds what was read, and reads it again after a change without closing the tab. */
function Held({ first }: { first: Everything }) {
  const manage = useCan('finder.settings.manage');
  const [held, setHeld] = useState(first);
  const [said, setSaid] = useState({ notice: '', problem: '' });
  const saved = (notice: string) => {
    loadEverything().then(
      (after) => {
        setHeld(after);
        setSaid({ notice, problem: '' });
      },
      () => {
        setSaid({ notice, problem: 'The page could not be read again. Open it again to see it.' });
      },
    );
  };
  const list = { manage, onSaved: saved };
  return (
    <>
      <Said {...said} />
      {!manage && (
        <p className="text-body text-muted">Ask an administrator if any of this should change.</p>
      )}
      <Tabs
        label="Settings"
        tabs={[
          {
            id: 'rules',
            label: 'How we bid',
            content: manage ? (
              <RulesForm
                settings={held.settings}
                onSaved={() => {
                  saved('Settings saved.');
                }}
              />
            ) : (
              <RulesShown settings={held.settings} />
            ),
          },
          {
            id: 'stages',
            label: 'Stages',
            content: <Stages stages={held.stages} updatedAt={held.stagesAt} {...list} />,
          },
          {
            id: 'fit',
            label: 'Fit questions',
            content: (
              <Questions questions={held.questions} updatedAt={held.questionsAt} {...list} />
            ),
          },
          { id: 'lists', label: 'Lists', content: <Lists choices={held.choices} {...list} /> },
        ]}
      />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadEverything);
  return (
    <>
      <PageHeader
        title="Bid Manager settings"
        description="The words, stages and rules your organisation bids by."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Settings' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(everything) => <Held first={everything} />}
      </WhenLoaded>
    </>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="finder.bids.read" title="Bid Manager settings">
      <Page />
    </Gate>
  );
}
