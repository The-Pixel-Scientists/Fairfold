// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How candidates are chosen: what the panel looks for, who is on it, and
// what it is not told while it shortlists.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  Panel,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  counted,
  Entry,
  keep,
  moved,
  named,
  naming,
  pathField,
  send,
  TextField,
  typedNumber,
  useOpened,
  without,
  wrongIn,
} from '@pixel-scientists/ui/tool';
import type { Kept } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  MAX_CRITERIA,
  MAX_NAMED_REFEREES,
  MAX_PANEL,
  saveVacancySelection,
} from '../contracts/index.ts';
import type { SelectionInput, Vacancy, VacancyChoices } from '../contracts/index.ts';

type CriterionDraft = Kept<SelectionInput['criteria'][number]> & { readonly scored: boolean };
type PanelDraft = Kept<SelectionInput['panel'][number]> & { readonly name: string };

interface Draft {
  blind: boolean;
  scorersNeeded: string;
  refereesWanted: number;
  hiddenFields: readonly string[];
  criteria: readonly CriterionDraft[];
  panel: readonly PanelDraft[];
}

const draftOf = (vacancy: Vacancy): Draft => ({
  blind: vacancy.blind,
  scorersNeeded: String(vacancy.scorersNeeded),
  refereesWanted: vacancy.refereesWanted,
  hiddenFields: vacancy.hiddenFields,
  criteria: vacancy.criteria.map(keep),
  panel: vacancy.panel.map(({ membershipId, name, sifts, interviews }) =>
    keep({ membershipId, name: name ?? 'Someone no longer here', sifts, interviews }),
  ),
});

const inputOf = (draft: Draft): SelectionInput => ({
  blind: draft.blind,
  scorersNeeded: typedNumber(draft.scorersNeeded),
  refereesWanted: draft.refereesWanted,
  hiddenFields: [...draft.hiddenFields],
  criteria: draft.criteria.map((criterion) => send(criterion, 'key', 'scored')),
  panel: draft.panel.map((member) => send(member, 'key', 'name')),
});

/** "Essential. At shortlisting and interview. Counts double." */
function criterionSummary({
  essential,
  atSift,
  atInterview,
  weight,
}: Pick<CriterionDraft, 'essential' | 'atSift' | 'atInterview' | 'weight'>): string {
  const steps = [...(atSift ? ['shortlisting'] : []), ...(atInterview ? ['interview'] : [])];
  return (
    [
      essential ? 'Essential' : 'Desirable',
      ...(steps.length === 0 ? [] : [`At ${steps.join(' and ')}`]),
      weightWords(weight),
    ].join('. ') + '.'
  );
}

export const weightWords = (weight: number): string =>
  weight === 1 ? 'Counts once' : weight === 2 ? 'Counts twice' : `Counts ${String(weight)} times`;

const fieldsOf = (draft: Draft): string[] => [
  'criteria',
  ...draft.criteria.flatMap((_, index) =>
    ['name', 'guidance', 'atSift', 'weight'].map((name) => `criteria-${String(index)}-${name}`),
  ),
  'panel',
  ...draft.panel.map((_, index) => `panel-${String(index)}-sifts`),
  'scorersNeeded',
  'refereesWanted',
  'hiddenFields',
];

function CriterionBoxes({
  form,
  box,
  value,
  change,
}: {
  form: ReturnType<typeof useSubmit>;
  box: (name: string) => string;
  value: CriterionDraft;
  change: (next: Partial<CriterionDraft>) => void;
}) {
  return (
    <>
      {value.scored && (
        <p className="text-sm text-muted">
          Someone has scored on this, so only the guidance can change.
        </p>
      )}
      <TextField
        form={form}
        id={box('name')}
        label="What you are looking for"
        hint="The advert shows this."
        value={value.name}
        onChange={(name) => {
          change({ name });
        }}
      />
      <AreaField
        form={form}
        id={box('guidance')}
        label="What good looks like (optional)"
        hint="Only the panel reads this."
        rows={3}
        value={value.guidance}
        onChange={(guidance) => {
          change({ guidance });
        }}
      />
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Checkbox
          label="Essential"
          checked={value.essential}
          onCheckedChange={(essential) => {
            change({ essential });
          }}
        />
        <Checkbox
          id={box('atSift')}
          label="Scored at shortlisting"
          checked={value.atSift}
          onCheckedChange={(atSift) => {
            change({ atSift });
          }}
        />
        <Checkbox
          label="Scored at interview"
          checked={value.atInterview}
          onCheckedChange={(atInterview) => {
            change({ atInterview });
          }}
        />
      </div>
      {form.errorFor(box('atSift')) !== undefined && (
        <p className="font-medium text-danger">{form.errorFor(box('atSift'))}</p>
      )}
      <ChoiceField
        form={form}
        id={box('weight')}
        label="How much it counts"
        none={null}
        value={String(value.weight)}
        onChange={(weight) => {
          change({ weight: Number(weight) });
        }}
        options={[1, 2, 3, 4, 5].map((weight) => ({
          value: String(weight),
          label: weightWords(weight),
        }))}
      />
    </>
  );
}

export function SelectionForm({
  vacancy,
  choices,
  onSaved,
  onCancel,
}: {
  vacancy: Vacancy;
  choices: VacancyChoices;
  onSaved: (vacancy: Vacancy) => void;
  onCancel: () => void;
}) {
  const [initial] = useState(() => draftOf(vacancy));
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const opened = useOpened(vacancy);
  const advertised = vacancy.openedAt !== null;
  const form = useSubmit(
    fieldsOf(draft),
    naming(pathField, async () => {
      const saved = await opened((options) =>
        call(
          saveVacancySelection,
          { params: { vacancyId: vacancy.id }, body: inputOf(draft) },
          options,
        ),
      );
      setDone(true);
      onSaved(saved);
    }),
  );
  const criterion = (index: number, change: Partial<CriterionDraft>) => {
    setDraft({
      ...draft,
      criteria: draft.criteria.map((item, at) => (at === index ? { ...item, ...change } : item)),
    });
  };
  const member = (index: number, change: Partial<PanelDraft>) => {
    setDraft({
      ...draft,
      panel: draft.panel.map((item, at) => (at === index ? { ...item, ...change } : item)),
    });
  };
  const free = choices.scorers.filter(
    ({ id }) => !draft.panel.some((on) => on.membershipId === id),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-4xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What you are looking for">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            Everyone is scored on the same things. The panel scores each one, then you decide:
            nothing here ranks or turns down anyone by itself.
          </p>
          <ol
            id="criteria"
            tabIndex={-1}
            className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden"
          >
            {draft.criteria.map((each, index) => {
              const box = (name: string) => `criteria-${String(index)}-${name}`;
              return (
                <Entry
                  key={each.key}
                  name={each.name}
                  index={index}
                  last={index === draft.criteria.length - 1}
                  summary={criterionSummary(each)}
                  startOpen={each.id === null}
                  wrong={wrongIn(form, box(''))}
                  onMove={(to) => {
                    setDraft({ ...draft, criteria: moved(draft.criteria, index, to) });
                  }}
                  onRemove={() => {
                    setDraft({ ...draft, criteria: without(draft.criteria, index) });
                  }}
                >
                  <CriterionBoxes
                    form={form}
                    box={box}
                    value={each}
                    change={(change) => {
                      criterion(index, change);
                    }}
                  />
                </Entry>
              );
            })}
          </ol>
          {draft.criteria.length < MAX_CRITERIA && (
            <div>
              <Button
                onClick={() => {
                  setDraft({
                    ...draft,
                    criteria: [
                      ...draft.criteria,
                      keep({
                        id: null,
                        name: '',
                        guidance: '',
                        essential: true,
                        atSift: true,
                        atInterview: true,
                        weight: 1,
                        scored: false,
                      }),
                    ],
                  });
                }}
              >
                Add a criterion
              </Button>
            </div>
          )}
        </div>
      </Panel>
      <Panel title="Who chooses">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">
            Each scores on their own, and sees the others’ scores only after sending theirs.
          </p>
          <ul
            id="panel"
            tabIndex={-1}
            className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden"
          >
            {draft.panel.map((each, index) => {
              const id = `panel-${String(index)}-sifts`;
              const error = form.errorFor(id);
              return (
                <li key={each.key} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                  <Checkbox
                    id={id}
                    label={`${each.name} shortlists`}
                    checked={each.sifts}
                    onCheckedChange={(sifts) => {
                      member(index, { sifts });
                    }}
                  />
                  <Checkbox
                    label={`${each.name} interviews`}
                    checked={each.interviews}
                    onCheckedChange={(interviews) => {
                      member(index, { interviews });
                    }}
                  />
                  <Button
                    onClick={() => {
                      setDraft({ ...draft, panel: without(draft.panel, index) });
                    }}
                  >
                    Take off <span className="sr-only">{each.name}</span>
                  </Button>
                  {error !== undefined && (
                    <p className="basis-full font-medium text-danger">{error}</p>
                  )}
                </li>
              );
            })}
          </ul>
          {free.length > 0 && draft.panel.length < MAX_PANEL && (
            <ChoiceField
              form={form}
              id="panel-add"
              label="Add someone to the panel"
              none="Choose someone"
              value=""
              onChange={(value) => {
                const chosen = free.find(({ id }) => id === value);
                if (chosen === undefined) return;
                setDraft({
                  ...draft,
                  panel: [
                    ...draft.panel,
                    keep({
                      membershipId: chosen.id,
                      name: chosen.name,
                      sifts: true,
                      interviews: true,
                    }),
                  ],
                });
              }}
              options={named(free)}
            />
          )}
          <TextField
            form={form}
            id="scorersNeeded"
            type="number"
            label="How many must score each candidate at shortlisting"
            hint={`You are warned before you move anyone with fewer. ${counted(draft.panel.filter(({ sifts }) => sifts).length, 'person shortlists', 'people shortlist')} now.`}
            value={draft.scorersNeeded}
            onChange={(scorersNeeded) => {
              setDraft({ ...draft, scorersNeeded });
            }}
          />
        </div>
      </Panel>
      <Panel title="References">
        <ChoiceField
          form={form}
          id="refereesWanted"
          label="How many referees each candidate names"
          hint="They add them on their application’s page once they have applied. Nobody is emailed until you ask for a reference."
          none={null}
          value={String(draft.refereesWanted)}
          onChange={(refereesWanted) => {
            setDraft({ ...draft, refereesWanted: Number(refereesWanted) });
          }}
          options={Array.from({ length: MAX_NAMED_REFEREES + 1 }, (_, count) => ({
            value: String(count),
            label: count === 0 ? 'None' : String(count),
          }))}
        />
      </Panel>
      {!advertised && (
        <Panel title="What the panel is not told while it shortlists">
          <div className="flex flex-col gap-4">
            <Checkbox
              label="Hide who candidates are"
              checked={draft.blind}
              onCheckedChange={(blind) => {
                setDraft({ ...draft, blind });
              }}
            />
            <p className="max-w-prose text-sm text-muted">
              Panel members see a number, not a name, and no contact details or files, until
              shortlisting is finished. This is fixed once you advertise the job.
            </p>
            {vacancy.formQuestions.length > 0 && (
              <fieldset id="hiddenFields" tabIndex={-1} className="flex flex-col gap-2">
                <legend className="mb-2 text-body font-medium text-ink">
                  Hide the answers to these questions as well
                </legend>
                {vacancy.formQuestions.map(({ id, label, identifies }) => (
                  <Checkbox
                    key={id}
                    label={
                      identifies && draft.blind ? `${label} (always hidden with names)` : label
                    }
                    checked={draft.hiddenFields.includes(id)}
                    onCheckedChange={(hide) => {
                      setDraft({
                        ...draft,
                        hiddenFields: hide
                          ? [...draft.hiddenFields, id]
                          : draft.hiddenFields.filter((other) => other !== id),
                      });
                    }}
                  />
                ))}
              </fieldset>
            )}
          </div>
        </Panel>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save criteria and panel
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
