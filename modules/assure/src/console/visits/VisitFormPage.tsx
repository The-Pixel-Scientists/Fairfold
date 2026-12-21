// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  NotFoundPage,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Textarea,
  WhenLoaded,
  Link,
  useCan,
  useLeaveGuard,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { assureMessages, visitTypes } from '../../contracts/index.ts';
import type { Visit } from '../../contracts/index.ts';
import { Gate, useParam } from '../Gate.tsx';
import { AddFile } from '../files/AddFile.tsx';
import { changeVisit, loadVisit, recordVisit, sendVisitFile, visitFileHref } from '../loaders.ts';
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

interface FollowUp {
  action: string;
  dueOn: string | null;
  done: boolean;
}

const fieldsFor = (followUps: readonly FollowUp[], evidence: readonly Evidence[]) => [
  ...FIELDS,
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
  const [done, setDone] = useState<Visit | null>(null);
  const retryKey = useRef<string | undefined>(undefined);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  const dirty =
    done === null &&
    (evidence.some(({ saved }) => !saved) ||
      (visit === null ? findings !== '' || organisation !== null : false));

  useLeaveGuard(dirty);
  useEffect(() => {
    if (done !== null) confirmation.current?.focus();
  }, [done]);

  const form = useSubmit(fieldsFor(followUps, evidence), async () => {
    if (type === '') {
      throw new ProblemError(400, 'Check the visit details and try again.', {
        errors: [{ field: 'body.type', message: assureMessages.visitType }],
      });
    }
    const shape = {
      visitedOn: visitedOn ?? '',
      planned,
      type,
      attendeePersonIds: attendees.map(({ id }) => id),
      findings,
      followUps: followUps.map((entry) => ({ ...entry, action: entry.action.trim() })),
      evidence: evidence.map(({ fileId, caption }) => ({ fileId, caption: caption.trim() })),
    };
    if (visit !== null) {
      const changed = await changeVisit(visit.id, shape);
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

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {done !== null && (
        <Notice tone="success" title="Saved">
          <h2 ref={confirmation} tabIndex={-1} className="font-semibold outline-offset-4">
            {visit === null ? 'Visit recorded' : 'Changes saved'}
          </h2>
          <p>
            <Link to={visitPath(done.id)}>Open the visit</Link>
          </p>
        </Notice>
      )}
      <Panel title="Visit">
        {visit === null ? (
          <>
            <div id="organisationId" tabIndex={-1} className="flex flex-col gap-2">
              <RecordPicker
                label="Organisation"
                hint="Search by name. Choose the organisation you visited."
                module="party"
                kind="party.organisation"
                onPick={setOrganisation}
              />
              <Chosen found={organisation} empty="No organisation chosen." />
              {form.errorFor('organisationId') !== undefined && (
                <p className="font-medium text-danger">{form.errorFor('organisationId')}</p>
              )}
            </div>
            {findsApplications && (
              <div className="flex flex-col gap-2">
                <RecordPicker
                  label="Application"
                  hint="Optional. Search by reference or name."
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
                { fileId: file.id, caption: captionFrom(file.name), name: file.name, saved: false },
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
  const visitId = useParam('visitId');
  const { state, retry } = useLoad(loadVisit, visitId);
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
              description={`Recorded on ${formatDay(visit.recordedAt.slice(0, 10))}. Changes are saved under your name.`}
            />
            <Form visit={visit} />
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
            description="What you saw, who was there and what happens next."
          />
          <Form visit={null} />
        </>
      ) : (
        <Edit />
      )}
    </Gate>
  );
}
