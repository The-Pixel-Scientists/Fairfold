// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The panel beside the drawing: whatever is chosen on the canvas, in full,
// with every setting it has. Where sent applications start; what happens when
// one arrives in a stage and the paths out of it; a path's words, conditions
// and sign-off. With nothing chosen, how to use the designer.

import { Button, CheckboxGroup, FormField, Input, RadioGroup, Select } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import {
  actionKinds,
  MAX_ACTIONS,
  MAX_ARRIVAL_RULES,
  signOffs,
  type Flow,
  type FlowAction,
  type FlowOptions,
  type FlowPath,
  type Stage,
} from '../../contracts/index.ts';
import type { Selection } from './Canvas.tsx';
import { ConditionList, ValueControl } from './Conditions.tsx';
import {
  actionWords,
  conditionFor,
  conditionsWords,
  fromWords,
  newItemId,
  pathWords,
  readableKey,
  takenIds,
  type Readable,
} from './model.ts';

export interface InspectorProps {
  readonly flow: Flow;
  readonly stages: readonly Stage[];
  readonly options: FlowOptions;
  readonly readables: readonly Readable[];
  readonly selection: Selection;
  readonly onSelect: (selection: Selection) => void;
  readonly onChange: (flow: Flow) => void;
  readonly onDraw: (from: string) => void;
}

function Panel({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby="flow-panel-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="flow-panel-title" className="text-lg font-semibold text-ink">
          {title}
        </h2>
        {intro !== undefined && <p className="text-sm text-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold text-ink">{children}</h3>;
}

const stageName = (stages: readonly Stage[], id: string) =>
  stages.find((stage) => stage.id === id)?.name ?? 'A removed stage';

/** Where sent applications start. */
function StartPanel({ flow, stages, readables, onChange }: InspectorProps) {
  const first = stages[0];
  const rules = flow.arrival;
  const set = (arrival: Flow['arrival']) => {
    onChange({ ...flow, arrival });
  };
  return (
    <Panel
      title="When an application is sent"
      intro={`The rules are checked in order and the first one that holds decides the stage it starts in. If none holds, it starts in ${first?.name ?? 'the first stage'}.`}
    >
      {rules.length === 0 && (
        <p className="rounded-md bg-sunken p-3 text-sm text-muted">
          Every application starts in {first?.name ?? 'the first stage'}. Add a rule to send some
          elsewhere, such as large requests straight to a senior review.
        </p>
      )}
      <ol className="flex flex-col gap-4">
        {rules.map((rule, index) => {
          const number = String(index + 1);
          return (
            <li key={rule.id} className="flex flex-col gap-3 rounded-lg border border-divider p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Heading>Rule {number}</Heading>
                <div className="flex gap-1">
                  <Button
                    variant="quiet"
                    className="min-h-0 px-2 py-0.5 text-sm"
                    aria-disabled={index === 0 || undefined}
                    onClick={() => {
                      if (index === 0) return;
                      const next = [...rules];
                      next.splice(index - 1, 0, ...next.splice(index, 1));
                      set(next);
                    }}
                  >
                    Earlier<span className="sr-only"> rule {number}</span>
                  </Button>
                  <Button
                    variant="quiet"
                    className="min-h-0 px-2 py-0.5 text-sm"
                    onClick={() => {
                      set(rules.filter((item) => item.id !== rule.id));
                    }}
                  >
                    Remove<span className="sr-only"> rule {number}</span>
                  </Button>
                </div>
              </div>
              <ConditionList
                conditions={rule.when}
                readables={readables}
                name={`Rule ${number} conditions`}
                add="Add a condition"
                onChange={(when) => {
                  set(rules.map((item) => (item.id === rule.id ? { ...item, when } : item)));
                }}
              />
              <FormField label="Then start it in">
                <Select
                  value={rule.to}
                  onChange={(event) => {
                    const to = event.currentTarget.value;
                    set(rules.map((item) => (item.id === rule.id ? { ...item, to } : item)));
                  }}
                >
                  {stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </li>
          );
        })}
      </ol>
      {rules.length < MAX_ARRIVAL_RULES && readables[0] !== undefined && first !== undefined && (
        <div>
          <Button
            onClick={() => {
              const start = readables[0];
              if (start === undefined) return;
              set([
                ...rules,
                {
                  id: newItemId('rule', takenIds(flow)),
                  when: [conditionFor(start)],
                  to: stages[1]?.id ?? first.id,
                },
              ]);
            }}
          >
            Add a rule
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** A new action of a kind, filled in with the first thing it can name. */
function newAction(
  kind: FlowAction['do'],
  stage: string,
  id: string,
  options: FlowOptions,
): FlowAction | undefined {
  switch (kind) {
    case 'owner': {
      const member = options.members[0];
      return member === undefined ? undefined : { id, stage, do: 'owner', member: member.id };
    }
    case 'team': {
      const team = options.teams[0];
      return team === undefined ? undefined : { id, stage, do: 'team', team: team.id };
    }
    case 'label': {
      const label = options.labels[0];
      return label === undefined ? undefined : { id, stage, do: 'label', label: label.id };
    }
    case 'field': {
      const field = options.fields.find(({ record }) => record === 'grant');
      return field === undefined
        ? undefined
        : { id, stage, do: 'field', key: field.key, value: null };
    }
  }
}

/** Why an action of a kind cannot be added yet, or nothing. */
function missingFor(kind: FlowAction['do'], options: FlowOptions): string | undefined {
  if (kind === 'owner' && options.members.length === 0) return 'No one can read applications yet.';
  if (kind === 'team' && options.teams.length === 0) return 'Add a team in Settings first.';
  if (kind === 'label' && options.labels.length === 0) return 'Add a label to submissions first.';
  if (kind === 'field' && !options.fields.some(({ record }) => record === 'grant')) {
    return 'Add one of your own fields on applications in Settings first.';
  }
  return undefined;
}

function ActionEditor({
  action,
  options,
  readables,
  number,
  onChange,
  onRemove,
}: {
  action: FlowAction;
  options: FlowOptions;
  readables: readonly Readable[];
  number: string;
  onChange: (action: FlowAction) => void;
  onRemove: () => void;
}) {
  let body: ReactNode;
  switch (action.do) {
    case 'owner':
      body = (
        <FormField label="Owner">
          <Select
            value={action.member}
            onChange={(event) => {
              onChange({ ...action, member: event.currentTarget.value });
            }}
          >
            {options.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        </FormField>
      );
      break;
    case 'team':
      body = (
        <FormField
          label="Team"
          hint="It goes to whoever in the team owns the fewest applications in this round."
        >
          <Select
            value={action.team}
            onChange={(event) => {
              onChange({ ...action, team: event.currentTarget.value });
            }}
          >
            {options.teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name} ({team.members} {team.members === 1 ? 'person' : 'people'})
              </option>
            ))}
          </Select>
        </FormField>
      );
      break;
    case 'label':
      body = (
        <FormField label="Label">
          <Select
            value={action.label}
            onChange={(event) => {
              onChange({ ...action, label: event.currentTarget.value });
            }}
          >
            {options.labels.map((label) => (
              <option key={label.id} value={label.id}>
                {label.name}
              </option>
            ))}
          </Select>
        </FormField>
      );
      break;
    case 'field': {
      const readable = readables.find(
        (item) => item.key === readableKey('grant_field', action.key),
      );
      const values = Array.isArray(action.value) ? action.value : [];
      body = (
        <div className="flex flex-col gap-2">
          <FormField label="Field">
            <Select
              value={action.key}
              onChange={(event) => {
                onChange({ ...action, key: event.currentTarget.value, value: null });
              }}
            >
              {options.fields
                .filter(({ record }) => record === 'grant')
                .map((field) => (
                  <option key={field.key} value={field.key}>
                    {field.label}
                  </option>
                ))}
            </Select>
          </FormField>
          {readable?.kind === 'multi' ? (
            <CheckboxGroup
              legend="Set it to"
              name={`${action.id}-values`}
              values={values}
              options={readable.choices.map(({ value, label }) => ({ value, label }))}
              onValuesChange={(next) => {
                onChange({ ...action, value: next.length === 0 ? null : next });
              }}
            />
          ) : readable === undefined ? null : (
            <ValueControl
              kind={readable.kind}
              choices={readable.choices}
              currency={readable.currency}
              value={Array.isArray(action.value) ? null : action.value}
              label="Set it to"
              onChange={(value) => {
                onChange({ ...action, value });
              }}
            />
          )}
        </div>
      );
      break;
    }
  }
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-divider p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink">{actionKinds[action.do]}</span>
        <Button variant="quiet" className="min-h-0 px-2 py-0.5 text-sm" onClick={onRemove}>
          Remove<span className="sr-only"> action {number}</span>
        </Button>
      </div>
      {body}
      <p className="text-xs text-muted">{actionWords(action, options)}.</p>
    </li>
  );
}

/** What happens when an application arrives in a stage, and the paths out of it. */
function StagePanel({ id, ...props }: InspectorProps & { id: string }) {
  const { flow, stages, options, readables, onChange, onSelect, onDraw } = props;
  const actions = flow.actions.filter((action) => action.stage === id);
  const out = flow.paths.filter((path) => path.from === id || path.from === 'any');
  const into = flow.paths.filter((path) => path.to === id);
  const name = stageName(stages, id);
  const setActions = (next: FlowAction[]) => {
    onChange({ ...flow, actions: [...flow.actions.filter((a) => a.stage !== id), ...next] });
  };
  const kinds = Object.keys(actionKinds) as FlowAction['do'][];
  const unreached = stages.filter(
    (stage) => stage.id !== id && !flow.paths.some((p) => p.from === id && p.to === stage.id),
  );

  return (
    <Panel
      title={name}
      intro="What happens when an application arrives here, and where it can go next."
    >
      <div className="flex flex-col gap-3">
        <Heading>When an application arrives</Heading>
        {actions.length === 0 ? (
          <p className="text-sm text-muted">
            Nothing happens. Add an action to route it on arrival.
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {actions.map((action, index) => (
              <ActionEditor
                key={action.id}
                action={action}
                options={options}
                readables={readables}
                number={String(index + 1)}
                onChange={(next) => {
                  setActions(actions.map((item) => (item.id === action.id ? next : item)));
                }}
                onRemove={() => {
                  setActions(actions.filter((item) => item.id !== action.id));
                }}
              />
            ))}
          </ol>
        )}
        {flow.actions.length < MAX_ACTIONS && (
          <div className="flex flex-wrap gap-2">
            {kinds.map((kind) => {
              const missing = missingFor(kind, options);
              return (
                <Button
                  key={kind}
                  title={missing}
                  aria-disabled={missing !== undefined || undefined}
                  onClick={() => {
                    const made = newAction(kind, id, newItemId('act', takenIds(flow)), options);
                    if (made !== undefined) setActions([...actions, made]);
                  }}
                >
                  {actionKinds[kind]}
                </Button>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-3 border-t border-divider pt-4">
        <Heading>Where it can go next</Heading>
        {out.length === 0 ? (
          <p className="text-sm text-muted">
            {flow.open
              ? 'No paths yet, so staff choose any stage.'
              : 'No paths yet, so applications stop here.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {out.map((path) => (
              <li key={path.id}>
                <Button
                  variant="quiet"
                  className="h-auto w-full justify-start text-left"
                  onClick={() => {
                    onSelect({ kind: 'path', id: path.id });
                  }}
                >
                  {pathWords(path, stages)}
                  {path.from === 'any' && ' (from any stage)'}
                  {path.signOff !== 'never' && ' · sign-off'}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Button
            onClick={() => {
              onDraw(id);
            }}
          >
            Draw a path from here
          </Button>
          {unreached.length > 0 && (
            <FormField label="Or add a path to" className="min-w-48 flex-1">
              <Select
                value=""
                onChange={(event) => {
                  const to = event.currentTarget.value;
                  if (to === '') return;
                  const path: FlowPath = {
                    id: newItemId('path', takenIds(flow)),
                    from: id,
                    to,
                    label: '',
                    when: [],
                    signOff: 'never',
                    signOffWhen: [],
                  };
                  onChange({ ...flow, paths: [...flow.paths, path] });
                  onSelect({ kind: 'path', id: path.id });
                }}
              >
                <option value="">Choose a stage</option>
                {unreached.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.name}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </div>
        {into.length > 0 && (
          <p className="text-sm text-muted">
            Arrives from {into.map((path) => fromWords(path, stages)).join(', ')}.
          </p>
        )}
      </div>
    </Panel>
  );
}

/** A path's words, conditions and sign-off. */
function PathPanel({ id, ...props }: InspectorProps & { id: string }) {
  const { flow, stages, readables, onChange, onSelect } = props;
  const path = flow.paths.find((item) => item.id === id);
  if (path === undefined) return null;
  const set = (next: Partial<FlowPath>) => {
    onChange({
      ...flow,
      paths: flow.paths.map((item) => (item.id === id ? { ...item, ...next } : item)),
    });
  };
  const taken = (from: string, to: string) =>
    flow.paths.some((item) => item.id !== id && item.from === from && item.to === to);

  return (
    <Panel
      title={`${fromWords(path, stages)} to ${stageName(stages, path.to)}`}
      intro="Staff see this path as a button on the application when it can be taken."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="From">
          <Select
            value={path.from}
            onChange={(event) => {
              const from = event.currentTarget.value;
              if (!taken(from, path.to)) set({ from });
            }}
          >
            <option value="any">Any stage</option>
            {stages
              .filter((stage) => stage.id !== path.to)
              .map((stage) => (
                <option key={stage.id} value={stage.id} disabled={taken(stage.id, path.to)}>
                  {stage.name}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField label="To">
          <Select
            value={path.to}
            onChange={(event) => {
              const to = event.currentTarget.value;
              if (!taken(path.from, to)) set({ to });
            }}
          >
            {stages
              .filter((stage) => stage.id !== path.from)
              .map((stage) => (
                <option key={stage.id} value={stage.id} disabled={taken(path.from, stage.id)}>
                  {stage.name}
                </option>
              ))}
          </Select>
        </FormField>
      </div>
      <FormField
        label="Button words"
        optional
        hint={`Left blank, the button says “Move to ${stageName(stages, path.to)}”.`}
      >
        <Input
          value={path.label}
          maxLength={60}
          onChange={(event) => {
            set({ label: event.currentTarget.value });
          }}
        />
      </FormField>
      <div className="flex flex-col gap-3 border-t border-divider pt-4">
        <Heading>Only when</Heading>
        <p className="text-sm text-muted">
          {path.when.length === 0
            ? 'This path can always be taken. Add conditions to allow it only for some applications.'
            : 'Every condition must hold for the path to be offered.'}
        </p>
        <ConditionList
          conditions={path.when}
          readables={readables}
          name="Conditions for the path"
          add="Add a condition"
          onChange={(when) => {
            set({ when });
          }}
        />
      </div>
      <div className="flex flex-col gap-3 border-t border-divider pt-4">
        <RadioGroup
          legend="Sign-off"
          name={`${path.id}-sign-off`}
          value={path.signOff}
          hint="Someone who may sign off moves approves it, from the application or the Approvals inbox. Set how many must agree in Settings, Approvals."
          options={Object.entries(signOffs).map(([value, label]) => ({ value, label }))}
          onValueChange={(value) => {
            const signOff = value as FlowPath['signOff'];
            const start = readables[0];
            set({
              signOff,
              signOffWhen:
                signOff === 'when' && path.signOffWhen.length === 0 && start !== undefined
                  ? [conditionFor(start)]
                  : signOff === 'when'
                    ? path.signOffWhen
                    : [],
            });
          }}
        />
        {path.signOff === 'when' && (
          <ConditionList
            conditions={path.signOffWhen}
            readables={readables}
            name="When the move needs sign-off"
            add="Add a condition"
            onChange={(signOffWhen) => {
              set({ signOffWhen });
            }}
          />
        )}
      </div>
      <div className="border-t border-divider pt-4">
        <Button
          variant="quiet"
          className="text-danger hover:text-danger"
          onClick={() => {
            onChange({ ...flow, paths: flow.paths.filter((item) => item.id !== id) });
            onSelect(path.from === 'any' ? null : { kind: 'stage', id: path.from });
          }}
        >
          Remove this path
        </Button>
      </div>
    </Panel>
  );
}

/** With nothing chosen: what the drawing shows and how to change it. */
function Overview({ flow, stages, readables }: InspectorProps) {
  const signOff = flow.paths.filter((path) => path.signOff !== 'never').length;
  const conditional = flow.paths.filter((path) => path.when.length > 0);
  return (
    <Panel title="How applications move" intro="Choose a stage, an arrow or Sent to change it.">
      <dl className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Paths', flow.paths.length],
          ['Need sign-off', signOff],
          ['Actions', flow.actions.length],
        ].map(([term, count]) => (
          <div key={String(term)} className="rounded-md bg-sunken px-2 py-3">
            <dt className="text-xs text-muted">{term}</dt>
            <dd className="text-xl font-semibold text-ink">{count}</dd>
          </div>
        ))}
      </dl>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
        <li>Drag a stage to lay the drawing out. Alt and the arrow keys move a chosen stage.</li>
        <li>Press + on a stage, then choose another, to draw a path between them.</li>
        <li>A dashed arrow holds only under conditions; an amber one needs sign-off.</li>
      </ul>
      {conditional.length > 0 && (
        <div className="flex flex-col gap-1">
          <Heading>Paths with conditions</Heading>
          <ul className="flex flex-col gap-1 text-sm text-muted">
            {conditional.map((path) => (
              <li key={path.id}>
                <span className="text-ink">{pathWords(path, stages)}</span>: only when{' '}
                {conditionsWords(path.when, readables)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

export function FlowInspector(props: InspectorProps) {
  const { selection } = props;
  if (selection === null) return <Overview {...props} />;
  if (selection.kind === 'start') return <StartPanel {...props} />;
  if (selection.kind === 'stage') return <StagePanel {...props} id={selection.id} />;
  return <PathPanel {...props} id={selection.id} />;
}
