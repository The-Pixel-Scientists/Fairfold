// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own kinds of money owed, the wording of its reminders
// and how often it chases. A kind once saved is archived, never removed, so
// what has it keeps it.

import {
  Button,
  ConfirmButton,
  DataTable,
  ErrorSummary,
  FormDialog,
  FormField,
  Input,
  PageHeader,
  Panel,
  Tag,
  Textarea,
  useAction,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  financeMessages,
  MAX_OWED_KINDS,
  MAX_OWED_TEMPLATES,
  owedPlaceholders,
} from '../contracts/index.ts';
import type { OwedKind, OwedTemplate, SavedOwedSettings } from '../contracts/index.ts';
import { loadOwedSettings, saveOwedSettings } from './loaders.ts';
import { PaymentsScreen, refuse } from './owed-parts.tsx';
import { OWED_PATH, PAYMENTS_PATH } from './paths.ts';
import { count } from './words.ts';

const TITLE = 'Kinds and reminders';

/** A new key, made from a name and unlike any other: `match_funding`, `match_funding_2`. */
export function keyFor(name: string, taken: readonly string[], otherwise: string): string {
  const words = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34);
  const base = words.length < 2 ? otherwise : words;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${String(n)}`;
  return key;
}

interface PartProps {
  settings: SavedOwedSettings;
  canManage: boolean;
  action: Action;
  onSaved: (settings: SavedOwedSettings) => void;
}

interface DialogProps<T> {
  /** What is being changed, or null for a new one. */
  entry: T | null;
  settings: SavedOwedSettings;
  onClose: () => void;
  onSaved: (settings: SavedOwedSettings) => void;
}

/** The list with one entry put in its place, or added at the end. */
const withEntry = <T,>(all: readonly T[], entry: T | null, saved: T): T[] =>
  entry === null ? [...all, saved] : all.map((each) => (each === entry ? saved : each));

function KindDialog({ entry, settings, onClose, onSaved }: DialogProps<OwedKind>) {
  const [label, setLabel] = useState(entry?.label ?? '');
  const [about, setAbout] = useState(entry?.about ?? '');
  const at = entry === null ? settings.kinds.length : settings.kinds.indexOf(entry);
  const field = (name: string) => `kinds.${String(at)}.${name}`;
  const form = useSubmit([field('label'), field('about')], async () => {
    const taken = settings.kinds.map(({ key }) => key);
    const saved = {
      key: entry?.key ?? keyFor(label, taken, 'owed_kind'),
      label,
      about,
      archived: entry?.archived ?? false,
    };
    onSaved(await saveOwedSettings(settings, { kinds: withEntry(settings.kinds, entry, saved) }));
  });
  return (
    <FormDialog
      title={entry === null ? 'Add a kind' : `Change ${entry.label}`}
      submit={entry === null ? 'Add the kind' : 'Save the kind'}
      form={form}
      onClose={onClose}
    >
      <FormField id={field('label')} label="Name" error={form.errorFor(field('label'))}>
        <Input
          value={label}
          maxLength={60}
          onChange={(event) => {
            setLabel(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={field('about')}
        label="What it means here"
        optional
        hint="Shown to whoever records money owed."
        error={form.errorFor(field('about'))}
      >
        <Textarea
          rows={3}
          value={about}
          onChange={(event) => {
            setAbout(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

function Kinds({ settings, canManage, action, onSaved }: PartProps) {
  const [open, setOpen] = useState<OwedKind | 'new' | null>(null);
  const columns: readonly Column<OwedKind>[] = [
    {
      key: 'label',
      header: 'Kind',
      rowHeader: true,
      cell: (kind) => (
        <span className="block min-w-48 whitespace-normal">
          {kind.label} {kind.archived && <Tag tone="neutral">Archived</Tag>}
          <span className="block text-sm font-normal text-muted">{kind.about}</span>
        </span>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (kind: OwedKind) => (
              <span className="flex flex-wrap gap-1">
                <Button
                  onClick={() => {
                    setOpen(kind);
                  }}
                >
                  Change<span className="sr-only"> {kind.label}</span>
                </Button>
                <Button
                  onClick={() =>
                    void action.run(
                      () =>
                        saveOwedSettings(settings, {
                          kinds: withEntry(settings.kinds, kind, {
                            ...kind,
                            archived: !kind.archived,
                          }),
                        }),
                      (saved) => {
                        onSaved(saved);
                        return kind.archived
                          ? `${kind.label} can be chosen again.`
                          : `${kind.label} archived. What already has it keeps it.`;
                      },
                    )
                  }
                >
                  {kind.archived ? 'Bring back' : 'Archive'}
                  <span className="sr-only"> {kind.label}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Kinds of money owed"
      actions={
        canManage &&
        settings.kinds.length < MAX_OWED_KINDS && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a kind
          </Button>
        )
      }
    >
      <DataTable
        caption="Your kinds of money owed"
        captionHidden
        columns={columns}
        rows={settings.kinds}
        rowKey={({ key }) => key}
      />
      {open !== null && (
        <KindDialog
          entry={open === 'new' ? null : open}
          settings={settings}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Kinds saved.');
          }}
        />
      )}
    </Panel>
  );
}

function TemplateDialog({ entry, settings, onClose, onSaved }: DialogProps<OwedTemplate>) {
  const [name, setName] = useState(entry?.name ?? '');
  const [subject, setSubject] = useState(entry?.subject ?? '');
  const [body, setBody] = useState(entry?.body ?? '');
  const at = entry === null ? settings.templates.length : settings.templates.indexOf(entry);
  const field = (part: string) => `templates.${String(at)}.${part}`;
  const form = useSubmit([field('name'), field('subject'), field('body')], async () => {
    const taken = settings.templates.map(({ key }) => key);
    const saved = { key: entry?.key ?? keyFor(name, taken, 'reminder'), name, subject, body };
    onSaved(
      await saveOwedSettings(settings, { templates: withEntry(settings.templates, entry, saved) }),
    );
  });
  return (
    <FormDialog
      title={entry === null ? 'Add a reminder' : `Change ${entry.name}`}
      submit={entry === null ? 'Add the reminder' : 'Save the reminder'}
      form={form}
      onClose={onClose}
    >
      <FormField
        id={field('name')}
        label="Name"
        hint="Only your colleagues see it."
        error={form.errorFor(field('name'))}
      >
        <Input
          value={name}
          maxLength={80}
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id={field('subject')} label="Subject" error={form.errorFor(field('subject'))}>
        <Input
          value={subject}
          maxLength={200}
          onChange={(event) => {
            setSubject(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id={field('body')} label="Message" error={form.errorFor(field('body'))}>
        <Textarea
          rows={12}
          value={body}
          onChange={(event) => {
            setBody(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="text-body text-muted">
        <p>These are filled in when a reminder is written:</p>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3">
          {Object.entries(owedPlaceholders).map(([key, meaning]) => (
            <div key={key} className="contents">
              <dt className="font-mono text-sm text-ink">{`{{${key}}}`}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </div>
    </FormDialog>
  );
}

function Templates({ settings, canManage, action, onSaved }: PartProps) {
  const [open, setOpen] = useState<OwedTemplate | 'new' | null>(null);
  const { templates } = settings;
  const save = (next: OwedTemplate[], done: string) =>
    void action.run(
      () => saveOwedSettings(settings, { templates: next }),
      (saved) => {
        onSaved(saved);
        return done;
      },
    );
  return (
    <Panel
      title="Reminders"
      actions={
        canManage &&
        templates.length < MAX_OWED_TEMPLATES && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a reminder
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        From the gentlest to the firmest. The first is offered before money is late, and each one
        after it the next time you chase. Whoever sends it can change the words first.
      </p>
      <ol className="flex flex-col divide-y divide-divider">
        {templates.map((template, at) => (
          <li
            key={template.key}
            className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
          >
            <span className="min-w-48 flex-1 text-body text-ink">
              <span className="font-semibold">
                {at + 1}. {template.name}
              </span>
              <span className="block text-sm text-muted">{template.subject}</span>
            </span>
            {canManage && (
              <span className="flex flex-wrap gap-1">
                {at > 0 && (
                  <Button
                    onClick={() => {
                      const next = [...templates];
                      next.splice(at - 1, 2, template, templates[at - 1] as OwedTemplate);
                      save(next, `${template.name} moved up.`);
                    }}
                  >
                    Move up<span className="sr-only"> {template.name}</span>
                  </Button>
                )}
                <Button
                  onClick={() => {
                    setOpen(template);
                  }}
                >
                  Change<span className="sr-only"> {template.name}</span>
                </Button>
                {templates.length > 1 && (
                  // Its subject and words go with it and cannot be brought back, so this asks first.
                  <ConfirmButton
                    label="Remove"
                    about={template.name}
                    variant="secondary"
                    title={`Remove ${template.name}?`}
                    detail="Its subject and words are deleted and cannot be brought back. Reminders already sent keep their words."
                    submit="Remove reminder"
                    action={() =>
                      saveOwedSettings(settings, {
                        templates: templates.filter((each) => each !== template),
                      })
                    }
                    onDone={(saved) => {
                      onSaved(saved);
                      action.say(
                        `${template.name} removed. Reminders already sent keep their words.`,
                      );
                    }}
                  />
                )}
              </span>
            )}
          </li>
        ))}
      </ol>
      {open !== null && (
        <TemplateDialog
          entry={open === 'new' ? null : open}
          settings={settings}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Reminders saved.');
          }}
        />
      )}
    </Panel>
  );
}

function ChaseDays({ settings, canManage, action, onSaved }: PartProps) {
  const [days, setDays] = useState(String(settings.chaseDays));
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['chaseDays'], async () => {
    if (!/^\d{1,3}$/.test(days.trim())) refuse('chaseDays', financeMessages.owedChaseDays);
    const saved = await saveOwedSettings(filled, { chaseDays: Number(days) });
    setFilled(saved);
    setDays(String(saved.chaseDays));
    onSaved(saved);
    action.say('Days saved.');
  });
  return (
    <Panel title="How often to chase">
      {canManage ? (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            id="chaseDays"
            label="Days to wait before late money is ready to chase again"
            hint="Nothing is sent by itself. This decides when it shows as ready to chase."
            error={form.errorFor('chaseDays')}
          >
            <Input
              value={days}
              inputMode="numeric"
              autoComplete="off"
              className="max-w-24"
              onChange={(event) => {
                setDays(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Save the days
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-body text-ink">
          Late money shows as ready to chase {count(settings.chaseDays, 'day')} after the last time.
        </p>
      )}
    </Panel>
  );
}

function Settings({ loaded }: { loaded: SavedOwedSettings }) {
  const [settings, setSettings] = useState(loaded);
  const canManage = useCan('finance.owed.manage');
  const action = useAction();
  const part = { settings, canManage, action, onSaved: setSettings };
  return (
    <>
      {action.said}
      <Kinds {...part} />
      <Templates {...part} />
      <ChaseDays {...part} />
    </>
  );
}

export default function OwedSettingsPage() {
  const { state, retry } = useLoad(loadOwedSettings);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Your own names for the kinds of money owed to you, and the words you chase it with. How many people approve a write-off is set under Settings, Approvals."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Money owed to you', to: OWED_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading your kinds and reminders" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
