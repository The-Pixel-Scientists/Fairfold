// SPDX-License-Identifier: AGPL-3.0-or-later

import { call, ProblemError } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Checkbox,
  CheckboxGroup,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  NotFoundPage,
  Notice,
  PageHeader,
  Panel,
  PickerFrame,
  RadioGroup,
  RecordHistory,
  Select,
  Textarea,
  WhenLoaded,
  Link,
  useCan,
  useLeaveGuard,
  useLoad,
  useSubmit,
  useTenantDay,
} from '@pixel-scientists/ui';
import { AddFile, useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useRef, useState } from 'react';

import { assureMessages, getVisitHistory, visitTypes, yesNoValues } from '../../contracts/index.ts';
import type { Checklist, Visit, VisitUpdate, Visitor } from '../../contracts/index.ts';
import { Gate, useParam } from '../Gate.tsx';
import { AnswerField } from '../checklists/AnswerField.tsx';
import {
  changeVisit,
  loadVisit,
  loadVisitChoices,
  recordVisit,
  sendVisitFile,
  visitFileHref,
} from '../loaders.ts';
import { VISITS_PATH, organisationLookupsPath, visitPath } from '../paths.ts';
import { formatDay, visitTypeWords } from '../words.ts';
import { RecordPicker } from './RecordPicker.tsx';
import type { Found } from './RecordPicker.tsx';

const FINDINGS_LIMIT = 10_000;
const ACTION_LIMIT = 300;
const CAPTION_LIMIT = 200;
const MAX_EVIDENCE = 20;
const EVIDENCE_HINT =
  'A PDF, Word or OpenDocument file, a spreadsheet, or a JPEG or PNG image, up to 10 MB. Get consent before adding a photo of anyone.';
const FIELDS = ['organisationId', 'visitedOn', 'type', 'attendeePersonIds', 'findings'] as const;

interface Evidence {
  fileId: string;
  caption: string;
  /** The checklist question it answers, or null. */
  itemId: string | null;
  /** Null where the file has been erased. */
  name: string | null;
  /** Whether the visit as saved holds it, so it can be downloaded. */
  saved: boolean;
}

/** A first caption from the file's name: no extension, at most the caption's length. */
const captionFrom = (name: string) =>
  (name.replace(/\.[^.]+$/, '').trim() || name).slice(0, CAPTION_LIMIT).trim();

const evidenceOf = (visit: Visit | null): Evidence[] =>
  (visit?.evidence ?? []).map((item) => ({ ...item, saved: true }));

type Answers = NonNullable<VisitUpdate['checklistAnswers']>;

const answerField = (itemId: string) => `checklistAnswers.${itemId}.value`;

/** The answers as the form holds them, by question: blank where there is none. */
const heldAnswers = (visit: Visit | null): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(visit?.checklistAnswers ?? {}).map(([id, { value }]) => [id, value]),
  );

/** The answers to send: one of its question's kind for each that is not blank. */
export function answersToSend(
  checklist: Checklist | null,
  held: Readonly<Record<string, string>>,
): Answers {
  const answers: Answers = {};
  for (const { id, kind } of checklist?.version.items ?? []) {
    const value = held[id]?.trim() ?? '';
    if (value === '' || kind === 'file') continue;
    if (kind === 'yes_no') {
      const choice = yesNoValues.find((known) => known === value);
      if (choice !== undefined) answers[id] = { kind, value: choice };
    } else answers[id] = { kind, value };
  }
  return answers;
}

interface FollowUp {
  action: string;
  dueOn: string | null;
  done: boolean;
}

const fieldsFor = (
  followUps: readonly FollowUp[],
  evidence: readonly Evidence[],
  checklist: Checklist | null,
) => [
  ...FIELDS,
  ...(checklist?.version.items ?? []).map(({ id }) => answerField(id)),
  ...followUps.map((_, index) => `followUps.${String(index)}.action`),
  'evidence',
  ...evidence.map((_, index) => `evidence.${String(index)}.caption`),
];

function Chosen({ found, empty }: { found: Found | null; empty: string }) {
  return <p className="text-body">{found === null ? empty : found.label}</p>;
}

function Form({ visit }: { visit: Visit | null }) {
  const [organisation, setOrganisation] = useState<Found | null>(null);
  const [application, setApplication] = useState<Found | null>(null);
  // Only someone who can read applications can search them; for anyone else the box would never find one.
  const findsApplications = useCan('grants.applications.read');
  const [visitedOn, setVisitedOn] = useState<string | null>(visit?.visitedOn ?? null);
  const [planned, setPlanned] = useState(visit?.planned ?? false);
  const [type, setType] = useState<Visit['type'] | ''>(visit?.type ?? '');
  const [attendees, setAttendees] = useState<readonly Found[]>(
    (visit?.attendees ?? []).map(({ id, name }, index) => ({
      id,
      label: name ?? `Attendee ${String(index + 1)}, no longer on record`,
    })),
  );
  const [findings, setFindings] = useState(visit?.findings ?? '');
  const [followUps, setFollowUps] = useState<readonly FollowUp[]>(visit?.followUps ?? []);
  const [evidence, setEvidence] = useState<readonly Evidence[]>(() => evidenceOf(visit));
  const [going, setGoing] = useState<readonly Visitor[]>(visit?.members ?? []);
  const [checklist, setChecklist] = useState<Checklist | null>(visit?.checklist ?? null);
  const [answers, setAnswers] = useState(() => heldAnswers(visit));
  const { state: choices, retry: retryChoices } = useLoad(loadVisitChoices);
  const [done, setDone] = useState<Visit | null>(null);
  const retryKey = useRef<string | undefined>(undefined);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  const dirty =
    done === null &&
    (evidence.some(({ saved }) => !saved) ||
      (visit === null ? findings !== '' || organisation !== null : false));

  const fileItems = checklist?.version.items.filter(({ kind }) => kind === 'file') ?? [];

  useLeaveGuard(dirty);
  useEffect(() => {
    if (done !== null) confirmation.current?.focus();
  }, [done]);

  const opened = useOpened(visit);
  const form = useSubmit(fieldsFor(followUps, evidence, checklist), async () => {
    const missing = [
      ...(visit === null && organisation === null
        ? [{ field: 'body.organisationId', message: assureMessages.visitOrganisation }]
        : []),
      ...(type === '' ? [{ field: 'body.type', message: assureMessages.visitType }] : []),
    ];
    // `type` is asked for again only so that what follows knows it is chosen.
    if (missing.length > 0 || type === '') {
      throw new ProblemError(400, 'Check the visit details and try again.', { errors: missing });
    }
    const shape = {
      visitedOn: visitedOn ?? '',
      planned,
      type,
      attendeePersonIds: attendees.map(({ id }) => id),
      findings,
      followUps: followUps.map((entry) => ({ ...entry, action: entry.action.trim() })),
      evidence: evidence.map(({ fileId, caption, itemId }) => ({
        fileId,
        caption: caption.trim(),
        itemId: fileItems.some(({ id }) => id === itemId) ? itemId : null,
      })),
      goingIds: going.map(({ membershipId }) => membershipId),
      checklistId: checklist?.id ?? null,
      checklistAnswers: answersToSend(checklist, answers),
    };
    if (visit !== null) {
      const changed = await opened((options) => changeVisit(visit.id, shape, options));
      setEvidence(evidenceOf(changed));
      setDone(changed);
      return;
    }
    try {
      const body = {
        organisationId: organisation?.id ?? '',
        applicationId: application?.id ?? null,
        ...shape,
      };
      setDone(await recordVisit(body, retryKey.current));
    } catch (error) {
      const sent = (error as { idempotencyKey?: string | null }).idempotencyKey;
      retryKey.current = typeof sent === 'string' ? sent : undefined;
      throw error;
    }
  });

  const setCaption = (index: number, caption: string) => {
    retryKey.current = undefined;
    setEvidence(evidence.map((entry, at) => (at === index ? { ...entry, caption } : entry)));
  };

  const setFollowUp = (index: number, next: FollowUp) => {
    retryKey.current = undefined;
    setFollowUps(followUps.map((entry, at) => (at === index ? next : entry)));
  };

  const saved = done !== null && (
    <Notice tone="success" title="Saved">
      <h2 ref={confirmation} tabIndex={-1} className="font-semibold outline-offset-4">
        {visit === null ? 'Visit recorded' : 'Changes saved'}
      </h2>
      <p>
        <Link to={visitPath(done.id)}>Open the visit</Link>
      </p>
    </Notice>
  );
  // A visit just recorded leaves no form behind, so it cannot be recorded twice.
  if (visit === null && done !== null) return saved;

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {saved}
      <Panel title="Visit">
        {visit === null ? (
          <>
            <PickerFrame id="organisationId" error={form.errorFor('organisationId')}>
              <RecordPicker
                label="Organisation"
                hint="Search by name. Choose the organisation you visited."
                module="party"
                kind="party.organisation"
                onPick={setOrganisation}
              />
              <Chosen found={organisation} empty="No organisation chosen." />
            </PickerFrame>
            {findsApplications && (
              <div className="flex flex-col gap-2">
                <RecordPicker
                  label="Application (optional)"
                  hint="Search by reference or name."
                  module="grants"
                  kind="grants.application"
                  onPick={setApplication}
                />
                <Chosen found={application} empty="No application chosen." />
              </div>
            )}
          </>
        ) : (
          <p>
            This visit was to <strong className="font-medium">{visit.organisationName}</strong>.{' '}
            <Link to={organisationLookupsPath(visit.organisationId)}>
              Registry details <span className="sr-only">for {visit.organisationName}</span>
            </Link>
          </p>
        )}
        <Checkbox
          className="self-start"
          label="Planned, not yet made: untick it once the visit has taken place"
          checked={planned}
          onCheckedChange={setPlanned}
        />
        <DateInput
          legend={planned ? 'Date planned' : 'Date of visit'}
          id="visitedOn"
          value={visitedOn}
          onChange={setVisitedOn}
          error={form.errorFor('visitedOn')}
        />
        <RadioGroup
          legend="How the visit took place"
          name="type"
          id="type"
          value={type}
          onValueChange={(value) => {
            setType(visitTypes.find((known) => known === value) ?? '');
          }}
          options={visitTypes.map((value) => ({ value, label: visitTypeWords[value] }))}
          error={form.errorFor('type')}
        />
      </Panel>
      <Panel title="Who is going">
        <WhenLoaded state={choices} label="Loading staff" retry={retryChoices}>
          {({ members }) => {
            const listed = [
              ...members,
              ...going.filter(
                ({ membershipId }) => !members.some((one) => one.membershipId === membershipId),
              ),
            ];
            return (
              <CheckboxGroup
                legend="Staff"
                hint="Anyone chosen can take the visit out on their phone in the Field App."
                id="goingIds"
                name="goingIds"
                values={going.map(({ membershipId }) => membershipId)}
                onValuesChange={(chosen) => {
                  retryKey.current = undefined;
                  setGoing(listed.filter(({ membershipId }) => chosen.includes(membershipId)));
                }}
                options={listed.map(({ membershipId, name }) => ({
                  value: membershipId,
                  label: name ?? 'A member with no name on record',
                }))}
              />
            );
          }}
        </WhenLoaded>
      </Panel>
      <Panel title="Attendees">
        <RecordPicker
          label="Add an attendee"
          hint="Search for a person by name. Choose from the results."
          module="party"
          kind="party.person"
          onPick={(person) => {
            if (!attendees.some(({ id }) => id === person.id)) setAttendees([...attendees, person]);
            setSaid(`${person.label} added.`);
          }}
        />
        <div id="attendeePersonIds" tabIndex={-1}>
          {form.errorFor('attendeePersonIds') !== undefined && (
            <p className="font-medium text-danger">{form.errorFor('attendeePersonIds')}</p>
          )}
          {attendees.length === 0 ? (
            <p className="text-muted">No attendees added.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {attendees.map((person) => (
                <li key={person.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words">{person.label}</span>
                  <Button
                    onClick={() => {
                      setAttendees(attendees.filter(({ id }) => id !== person.id));
                      setSaid(`${person.label} removed.`);
                    }}
                  >
                    {`Remove ${person.label}`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p role="status" className="sr-only">
          {said}
        </p>
      </Panel>
      <Panel title="Checklist">
        <WhenLoaded state={choices} label="Loading checklists" retry={retryChoices}>
          {({ checklists }) => (
            <FormField
              label="Checklist"
              id="checklistId"
              optional
              hint="The visit keeps the questions as they are now, even if the checklist changes later."
            >
              <Select
                value={checklist?.id ?? ''}
                onChange={(event) => {
                  retryKey.current = undefined;
                  const chosen = event.target.value;
                  setChecklist(
                    (visit?.checklist?.id === chosen
                      ? visit.checklist
                      : checklists.find(({ id }) => id === chosen)) ?? null,
                  );
                }}
              >
                <option value="">No checklist</option>
                {checklist !== null && !checklists.some(({ id }) => id === checklist.id) && (
                  <option value={checklist.id}>{`${checklist.version.name} (archived)`}</option>
                )}
                {checklists.map(({ id, version }) => (
                  <option key={id} value={id}>
                    {version.name}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </WhenLoaded>
        {(checklist?.version.items ?? []).map((item) =>
          item.kind === 'file' ? (
            <p key={item.id} className="text-body text-muted">
              <span className="font-medium text-ink">{item.label}</span>:{' '}
              {evidence.some(({ itemId }) => itemId === item.id)
                ? 'answered by a file under Evidence.'
                : 'add a file under Evidence and choose this question for it.'}
            </p>
          ) : (
            <AnswerField
              key={item.id}
              item={item}
              field={answerField(item.id)}
              value={answers[item.id] ?? ''}
              error={form.errorFor(answerField(item.id))}
              onChange={(value) => {
                retryKey.current = undefined;
                setAnswers({ ...answers, [item.id]: value });
              }}
            />
          ),
        )}
      </Panel>
      <Panel title="Findings and follow-up">
        <FormField
          label="Findings"
          id="findings"
          hint={`${String(findings.length)} of ${String(FINDINGS_LIMIT)} characters. These may name people, so keep to what the visit needs.`}
          error={form.errorFor('findings')}
        >
          <Textarea
            rows={6}
            maxLength={FINDINGS_LIMIT}
            value={findings}
            onChange={(event) => {
              setFindings(event.target.value);
            }}
          />
        </FormField>
        {followUps.length > 0 && (
          <ul className="flex flex-col gap-3">
            {followUps.map((entry, index) => {
              const at = `followUps.${String(index)}.action`;
              return (
                <li key={at} className="flex flex-col gap-2 rounded-lg border border-divider p-3">
                  <FormField
                    label={`Follow-up ${String(index + 1)}`}
                    id={at}
                    hint={`${String(entry.action.length)} of ${String(ACTION_LIMIT)} characters.`}
                    error={form.errorFor(at)}
                  >
                    <Input
                      value={entry.action}
                      maxLength={ACTION_LIMIT}
                      onChange={(event) => {
                        setFollowUp(index, { ...entry, action: event.target.value });
                      }}
                    />
                  </FormField>
                  <Checkbox
                    className="self-start"
                    label="Done"
                    checked={entry.done}
                    onCheckedChange={(checked) => {
                      setFollowUp(index, { ...entry, done: checked });
                    }}
                  />
                  <div>
                    <Button
                      onClick={() => {
                        setFollowUps(followUps.filter((_, position) => position !== index));
                      }}
                    >
                      {`Remove follow-up ${String(index + 1)}`}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div>
          <Button
            onClick={() => {
              setFollowUps([...followUps, { action: '', dueOn: null, done: false }]);
            }}
          >
            Add follow-up
          </Button>
        </div>
      </Panel>
      <Panel title="Evidence">
        <p className="text-body text-muted">
          Files such as a photo or a signed note, each with a short caption. Each file is checked
          for viruses as it is added, and is kept with the visit when you save.
        </p>
        {evidence.length > 0 && (
          <ul role="list" className="flex flex-col gap-3">
            {evidence.map((entry, index) => {
              const at = `evidence.${String(index)}.caption`;
              const name = entry.name ?? 'A file that has been erased';
              return (
                <li
                  key={entry.fileId}
                  className="flex flex-col gap-2 rounded-lg border border-divider p-3"
                >
                  <p className="text-body">
                    {visit !== null && entry.saved && entry.name !== null ? (
                      <a
                        className="text-ink underline decoration-current/45 underline-offset-[0.22em]"
                        href={visitFileHref(visit.id, entry.fileId)}
                      >
                        {name}
                      </a>
                    ) : (
                      <span className="text-ink">
                        {entry.saved ? name : `${name} (not saved yet)`}
                      </span>
                    )}
                  </p>
                  <FormField
                    label={`Caption for file ${String(index + 1)}`}
                    id={at}
                    hint={`${String(entry.caption.length)} of ${String(CAPTION_LIMIT)} characters.`}
                    error={form.errorFor(at)}
                  >
                    <Input
                      value={entry.caption}
                      maxLength={CAPTION_LIMIT}
                      onChange={(event) => {
                        setCaption(index, event.target.value);
                      }}
                    />
                  </FormField>
                  {fileItems.length > 0 && (
                    <FormField
                      label={`Question file ${String(index + 1)} answers`}
                      id={`evidence.${String(index)}.itemId`}
                    >
                      <Select
                        value={entry.itemId ?? ''}
                        onChange={(event) => {
                          const itemId = event.target.value === '' ? null : event.target.value;
                          retryKey.current = undefined;
                          setEvidence(
                            evidence.map((other, position) =>
                              position === index ? { ...other, itemId } : other,
                            ),
                          );
                        }}
                      >
                        <option value="">None, it is for the visit as a whole</option>
                        {fileItems.map(({ id, label }) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                  )}
                  <div>
                    <Button
                      onClick={() => {
                        retryKey.current = undefined;
                        setEvidence(evidence.filter((_, position) => position !== index));
                      }}
                    >
                      {`Remove file ${String(index + 1)}`}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {evidence.length < MAX_EVIDENCE ? (
          <AddFile
            label="Add a file"
            hint={EVIDENCE_HINT}
            send={sendVisitFile}
            onAdded={(file) => {
              retryKey.current = undefined;
              setEvidence([
                ...evidence,
                {
                  fileId: file.id,
                  caption: captionFrom(file.name),
                  itemId: null,
                  name: file.name,
                  saved: false,
                },
              ]);
            }}
          />
        ) : (
          <p className="text-body text-muted">{`A visit holds up to ${String(MAX_EVIDENCE)} files. Remove one to add another.`}</p>
        )}
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {visit === null ? 'Record visit' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function Edit() {
  const tenantDay = useTenantDay();
  const visitId = useParam('visitId');
  const { state, retry } = useLoad(loadVisit, visitId);
  const history = useCallback(
    (query: RecordHistoryQuery) => call(getVisitHistory, { params: { visitId }, query }),
    [visitId],
  );
  return (
    <WhenLoaded state={state} label="Loading the visit" retry={retry}>
      {(visit) =>
        'state' in visit ? (
          <NotFoundPage />
        ) : (
          <>
            <PageHeader
              breadcrumbs={[
                { label: 'Visits', to: VISITS_PATH },
                { label: visit.organisationName },
              ]}
              title={`Visit to ${visit.organisationName}`}
              description={`Recorded on ${formatDay(tenantDay(visit.recordedAt))}. Changes are saved under your name.`}
            />
            <Form visit={visit} />
            <RecordHistory load={history} what="this visit" />
          </>
        )
      }
    </WhenLoaded>
  );
}

export default function VisitFormPage() {
  const isNew = useParam('visitId') === '';
  return (
    <Gate permission="assure.visits.manage">
      {isNew ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: 'Visits', to: VISITS_PATH }, { label: 'Record a visit' }]}
            title="Record a visit"
            description="Book one ahead or write one up: who is going, what you saw and what happens next."
          />
          <Form visit={null} />
        </>
      ) : (
        <Edit />
      )}
    </Gate>
  );
}
