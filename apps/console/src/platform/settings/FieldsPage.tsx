// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own fields (issue 180): the themes, regions, sizes and flags
// it records on organisations, people, applications and grants, and
// programmes, beyond what Fairfold ships. The admin names each field, picks
// its kind of value (short or long text, radio buttons, a drop-down, tick
// boxes, a number, money, a date, yes or no, an email or web address or a
// phone number), the records it is on and who may see it beyond staff. A
// form builder can then ask any of them as a question. The page sends the
// definitions whole. A field's key is made from its first name and never
// changes, so renaming a field or a choice keeps the values already recorded.
// Removing a field keeps its values, unread, for when it is added back. A
// choice some records have is not taken off without saying how many, and can
// stop being offered instead (#1153).

import {
  customFieldClassifications,
  customFieldRecords,
  customFieldTypes,
  isListed,
  MAX_CUSTOM_FIELDS,
  MAX_CUSTOM_OPTIONS,
  type CustomField,
  type CustomFieldClassification,
  type CustomFieldRecord,
  type CustomFieldType,
  type CustomFieldsResponse,
} from '@pixel-scientists/domain/platform';
import { getCustomFields, updateCustomFields } from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  CheckboxGroup,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Select,
  asProblem,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

interface Choice {
  readonly key: string;
  readonly label: string;
  readonly retired?: true | undefined;
}

interface Draft {
  /** Set once the field is saved; until then the key follows the name. */
  readonly saved: boolean;
  readonly key: string;
  readonly label: string;
  readonly help: string;
  readonly type: CustomFieldType;
  readonly records: readonly CustomFieldRecord[];
  readonly classification: CustomFieldClassification;
  readonly options: readonly Choice[];
}

const typeKeys = Object.keys(customFieldTypes) as CustomFieldType[];
const recordKeys = Object.keys(customFieldRecords) as CustomFieldRecord[];
const listed = isListed;

/** A field on people holds their personal data, so it is on people alone. */
const onPeople = (records: readonly CustomFieldRecord[]) => records.includes('person');

/** The records and classification after the admin ticks or unticks records. */
function withRecords(draft: Draft, records: CustomFieldRecord[]): Partial<Draft> {
  const people = onPeople(records) && !onPeople(draft.records);
  if (people) return { records: ['person'], classification: 'personal' };
  if (onPeople(draft.records) && records.length > 1) {
    const others = records.filter((record) => record !== 'person');
    return { records: others, classification: 'internal' };
  }
  if (records.length === 0 || onPeople(records)) return { records };
  return {
    records,
    classification: draft.classification === 'personal' ? 'internal' : draft.classification,
  };
}

/** Names the session owns; a key may not start with one. */
const OWNED = /^(?:tenant|actor|user|created_by|updated_by)/;

/** `Region of work` → `region_of_work`, unique among `taken`. */
export function keyFrom(label: string, taken: ReadonlySet<string>, fallback = 'field'): string {
  let base = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 32);
  if (base.length < 2 || OWNED.test(base)) base = fallback;
  let key = base;
  let index = 2;
  while (taken.has(key)) {
    key = `${base}_${String(index)}`;
    index += 1;
  }
  return key;
}

const draftOf = (field: CustomField): Draft => ({ ...field, saved: true });

type InUse = CustomFieldsResponse['inUse'];

/** How many records have each choice of one field. */
const countsOf = (inUse: InUse, field: string) =>
  new Map((inUse ?? []).flatMap((use) => (use.field === field ? [[use.option, use.records]] : [])));

/** The fields as drafted. An empty choice is dropped, unless records have it: then it needs a name. */
function fieldsOf(drafts: readonly Draft[], inUse: InUse): CustomField[] {
  return drafts.map(({ key, label, help, type, records, classification, options }) => ({
    key,
    label: label.trim(),
    help: help.trim(),
    type,
    records: [...records],
    classification,
    options: listed(type)
      ? options
          .filter((option) => option.label.trim() !== '' || countsOf(inUse, key).has(option.key))
          .map((o) => ({ ...o, label: o.label.trim() }))
      : [],
  }));
}

/** A new field's key follows its name; a saved one's never changes. */
function withKeys(drafts: readonly Draft[]): Draft[] {
  const taken = new Set(drafts.filter(({ saved }) => saved).map(({ key }) => key));
  return drafts.map((draft) => {
    if (draft.saved) return draft;
    const key = keyFrom(draft.label, taken);
    taken.add(key);
    return { ...draft, key };
  });
}

const box = (index: number, part: string) => `field-${String(index)}-${part}`;
const PARTS = ['label', 'help', 'type', 'records', 'classification', 'options', 'key'] as const;
const FIELDS = [
  ...Array.from({ length: MAX_CUSTOM_FIELDS }, (_, index) =>
    PARTS.map((part) => box(index, part)),
  ).flat(),
  'fields',
] as const;

/** Where the server's problem belongs on this page. */
function fieldFor(field: string): string {
  const match = /^body\.fields\.(\d+)\.([a-z]+)/.exec(field);
  if (match && (PARTS as readonly string[]).includes(match[2] ?? '')) {
    return box(Number(match[1]), match[2] ?? 'label');
  }
  return 'fields';
}

function remap(error: unknown): unknown {
  const problem = asProblem(error);
  if (problem === null) return error;
  return {
    ...problem,
    errors: problem.errors.map(({ field, message }) => ({ field: fieldFor(field), message })),
  };
}

function ChoicesEditor({
  index,
  draft,
  name,
  inUse,
  error,
  onChange,
}: {
  index: number;
  draft: Draft;
  /** How many records have each choice, by its key. */
  inUse: ReadonlyMap<string, number>;
  /** The field the choices are for, as its heading has it. */
  name: string;
  error: string | undefined;
  onChange: (options: Choice[]) => void;
}) {
  const options = draft.options;
  const [asked, setAsked] = useState<Choice | null>(null);
  const holds = (count: number) => (count === 1 ? '1 record has' : `${String(count)} records have`);
  const offer = (key: string, offered: boolean) => {
    onChange(
      options.map((item) =>
        item.key === key
          ? { key, label: item.label, ...(offered ? {} : { retired: true as const }) }
          : item,
      ),
    );
  };
  const remove = (key: string) => {
    onChange(options.filter((item) => item.key !== key));
  };
  const add = () => {
    // A key old records still hold would give them the new choice.
    const taken = new Set([...options.map(({ key }) => key), ...inUse.keys()]);
    onChange([
      ...options,
      { key: keyFrom('', taken, `choice_${String(options.length + 1)}`), label: '' },
    ]);
  };
  return (
    <fieldset className="flex flex-col gap-3" id={box(index, 'options')}>
      <legend className="mb-2 text-body font-medium text-ink">Choices</legend>
      {error !== undefined && (
        <p className="text-body text-danger" id={`${box(index, 'options')}-error`}>
          {error}
        </p>
      )}
      <ol className="flex flex-col gap-2">
        {options.map((option, at) => (
          <li key={option.key} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <FormField
                id={`${box(index, 'options')}-${String(at)}`}
                label={`Choice ${String(at + 1)}`}
                hint={
                  option.retired === true
                    ? 'No longer offered. Records that have it keep it.'
                    : undefined
                }
              >
                <Input
                  value={option.label}
                  maxLength={80}
                  autoComplete="off"
                  onChange={(event) => {
                    const label = event.target.value;
                    onChange(options.map((item, i) => (i === at ? { ...item, label } : item)));
                  }}
                />
              </FormField>
            </div>
            {option.retired === true && (
              <Button
                type="button"
                onClick={() => {
                  offer(option.key, true);
                }}
              >
                Offer again{' '}
                <span className="sr-only">
                  choice {String(at + 1)} of {name}
                </span>
              </Button>
            )}
            <Button
              type="button"
              onClick={() => {
                if (inUse.has(option.key)) setAsked(option);
                else remove(option.key);
              }}
            >
              Remove{' '}
              <span className="sr-only">
                choice {String(at + 1)} of {name}
              </span>
            </Button>
          </li>
        ))}
      </ol>
      {options.length < MAX_CUSTOM_OPTIONS && (
        <div>
          <Button type="button" onClick={add}>
            Add a choice <span className="sr-only">to {name}</span>
          </Button>
        </div>
      )}
      {asked !== null && (
        <Dialog
          open
          onOpenChange={() => {
            setAsked(null);
          }}
          title={`${holds(inUse.get(asked.key) ?? 0)} ${asked.label}`}
          description={
            asked.retired === true
              ? `If you remove it, ${name} shows as not recorded on them.`
              : `If you stop offering it, they keep it and nobody can choose it for another record. If you remove it, ${name} shows as not recorded on them.`
          }
          actions={
            <>
              <Button
                type="button"
                variant="quiet"
                onClick={() => {
                  setAsked(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  remove(asked.key);
                  setAsked(null);
                }}
              >
                Remove it
              </Button>
              {asked.retired !== true && (
                <Button
                  type="button"
                  variant="primary"
                  data-autofocus
                  onClick={() => {
                    offer(asked.key, false);
                    setAsked(null);
                  }}
                >
                  Stop offering it
                </Button>
              )}
            </>
          }
        />
      )}
    </fieldset>
  );
}

const loadFields = () => callApi(getCustomFields, {});

const saveFields = keepingOthers<CustomFieldsResponse, { fields: CustomField[] }>({
  load: loadFields,
  input: ({ fields }) => ({ fields }),
  send: (body, options) => callApi(updateCustomFields, { body }, options),
});

function FieldsForm({ initial }: { initial: CustomFieldsResponse }) {
  const [opened, setOpened] = useState(initial);
  const { inUse } = opened;
  const saved = JSON.stringify(opened.fields);
  const [drafts, setDrafts] = useState<readonly Draft[]>(() => initial.fields.map(draftOf));
  const [done, setDone] = useState(false);
  useLeaveGuard(JSON.stringify(fieldsOf(drafts, inUse)) !== saved);

  const change = (next: (current: readonly Draft[]) => readonly Draft[]) => {
    setDone(false);
    setDrafts((current) => withKeys(next(current)));
  };
  const edit = (index: number, patch: Partial<Draft>) => {
    change((current) =>
      current.map((draft, at) => (at === index ? { ...draft, ...patch } : draft)),
    );
  };
  const move = (index: number, by: -1 | 1) => {
    change((current) => {
      const next = [...current];
      const [field] = next.splice(index, 1);
      if (field === undefined) return current;
      next.splice(index + by, 0, field);
      return next;
    });
  };

  const form = useSubmit(FIELDS, async () => {
    let result: CustomFieldsResponse;
    try {
      result = await saveFields(opened, { fields: fieldsOf(drafts, inUse) });
    } catch (error) {
      throw remap(error);
    }
    setOpened(result);
    setDrafts(result.fields.map(draftOf));
    setDone(true);
  });

  const nameOf = (draft: Draft, index: number) =>
    draft.label.trim() || `Field ${String(index + 1)}`;

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p className="text-body text-muted">
        Record what matters to you that Fairfold does not ask for already, such as a region, a
        theme, whether a grant is match funded or how a contact prefers to be reached. Staff fill
        these in on each record, application forms and report forms can ask them as questions, and
        the round flow can route applications by them. Fields on organisations, grants and
        programmes are facts about them; a field on people is that person&rsquo;s personal data.
      </p>
      {drafts.length === 0 && (
        <p className="rounded-md border border-divider bg-surface p-4 text-body text-muted">
          You have no fields of your own yet.
        </p>
      )}
      {drafts.map((draft, index) => (
        <SettingsCard
          key={draft.saved ? draft.key : `new-${String(index)}`}
          title={nameOf(draft, index)}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id={box(index, 'label')}
              label="Name"
              hint={draft.saved ? `Key ${draft.key}, which downloads use` : undefined}
              error={form.errorFor(box(index, 'label')) ?? form.errorFor(box(index, 'key'))}
            >
              <Input
                value={draft.label}
                maxLength={80}
                autoComplete="off"
                onChange={(event) => {
                  edit(index, { label: event.target.value });
                }}
              />
            </FormField>
            <FormField
              id={box(index, 'type')}
              label="Kind of value"
              error={form.errorFor(box(index, 'type'))}
            >
              <Select
                value={draft.type}
                onChange={(event) => {
                  const type = event.target.value as CustomFieldType;
                  const options =
                    listed(type) && draft.options.length === 0
                      ? [
                          { key: 'choice_1', label: '' },
                          { key: 'choice_2', label: '' },
                        ]
                      : draft.options;
                  edit(index, { type, options });
                }}
              >
                {typeKeys.map((type) => (
                  <option key={type} value={type}>
                    {customFieldTypes[type]}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <FormField
            id={box(index, 'help')}
            label="Hint for staff (optional)"
            error={form.errorFor(box(index, 'help'))}
          >
            <Input
              value={draft.help}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => {
                edit(index, { help: event.target.value });
              }}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <CheckboxGroup
              id={box(index, 'records')}
              legend="On"
              name={box(index, 'records')}
              values={draft.records}
              hint="A field on people holds their personal data, so it goes on people alone."
              onValuesChange={(values) => {
                edit(index, withRecords(draft, values as CustomFieldRecord[]));
              }}
              options={recordKeys.map((record) => ({
                value: record,
                label: customFieldRecords[record],
              }))}
              error={form.errorFor(box(index, 'records'))}
            />
            <FormField
              id={box(index, 'classification')}
              label="Who may see it"
              error={form.errorFor(box(index, 'classification'))}
            >
              <Select
                value={draft.classification}
                onChange={(event) => {
                  edit(index, {
                    classification: event.target.value as CustomFieldClassification,
                  });
                }}
              >
                {(onPeople(draft.records)
                  ? (['personal'] as const)
                  : (['internal', 'public'] as const)
                ).map((key) => (
                  <option key={key} value={key}>
                    {customFieldClassifications[key]}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          {listed(draft.type) && (
            <ChoicesEditor
              index={index}
              draft={draft}
              name={nameOf(draft, index)}
              inUse={countsOf(inUse, draft.key)}
              error={form.errorFor(box(index, 'options'))}
              onChange={(options) => {
                edit(index, { options });
              }}
            />
          )}
          <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
            <Button
              type="button"
              aria-disabled={index === 0 || undefined}
              onClick={() => {
                if (index > 0) move(index, -1);
              }}
            >
              Move up <span className="sr-only">{nameOf(draft, index)}</span>
            </Button>
            <Button
              type="button"
              aria-disabled={index === drafts.length - 1 || undefined}
              onClick={() => {
                if (index < drafts.length - 1) move(index, 1);
              }}
            >
              Move down <span className="sr-only">{nameOf(draft, index)}</span>
            </Button>
            <Button
              type="button"
              onClick={() => {
                change((current) => current.filter((_, at) => at !== index));
              }}
            >
              Remove <span className="sr-only">{nameOf(draft, index)}</span>
            </Button>
          </div>
        </SettingsCard>
      ))}
      {drafts.length < MAX_CUSTOM_FIELDS && (
        <div>
          <Button
            type="button"
            onClick={() => {
              change((current) => [
                ...current,
                {
                  saved: false,
                  key: '',
                  label: '',
                  help: '',
                  type: 'text',
                  records: ['grant'],
                  classification: 'internal',
                  options: [],
                },
              ]);
            }}
          >
            Add a field
          </Button>
        </div>
      )}
      <p className="text-body text-muted">
        Removing a field hides it everywhere but keeps what staff recorded, so adding it back with
        the same name brings the values back.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save fields
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done && 'Fields saved.'}
        </p>
      </div>
    </form>
  );
}

function Fields() {
  const { state, retry } = useLoad(loadFields);
  return (
    <WhenLoaded state={state} label="Loading your fields" retry={retry}>
      {(settings) => <FieldsForm initial={settings} />}
    </WhenLoaded>
  );
}

/** The fields the funder records on organisations, applications and grants. */
export default function FieldsPage() {
  return (
    <SettingsFrame title="Your own fields">
      <Fields />
    </SettingsFrame>
  );
}
