// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  ErrorSummary,
  FormField,
  Input,
  Notice,
  RadioGroup,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
  useWording,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { createProgramme, programmeStatuses, updateProgramme } from '../../contracts/index.ts';
import type { Programme, ProgrammeKind, ProgrammeStatus } from '../../contracts/index.ts';
import { FormFooter } from './FormFooter.tsx';
import { naming, topField } from './problems.ts';
import { PROGRAMMES_PATH, programmePath } from './paths.ts';

const FIELDS = ['title', 'summary', 'description', 'status', 'kind'] as const;

const kindHints = {
  grant: 'Applicants apply, and the programme funds the applications it accepts.',
  prize: 'Entrants apply, a panel judges, and the programme names and pays its winners.',
  challenge:
    'Entrants apply, panels score them at each stage, and they move on or out until the winners are named.',
  fellowship:
    'People apply as themselves. Each fellow has a host, dates, people who support them, reviews and a stipend.',
} as const satisfies Record<ProgrammeKind, string>;

const kinds = Object.keys(kindHints) as ProgrammeKind[];

const statusHints = {
  draft: 'Applicants cannot see it yet. Use this while you set it up.',
  open: 'Applicants can see it and apply to its open rounds.',
  closed: 'Applicants can no longer apply.',
} as const satisfies Record<ProgrammeStatus, string>;

const statusOptions = (Object.keys(programmeStatuses) as ProgrammeStatus[]).map((value) => ({
  value,
  label: programmeStatuses[value],
  hint: statusHints[value],
}));

const blank = {
  title: '',
  summary: '',
  description: '',
  status: 'draft',
  kind: 'grant',
} as const;

/**
 * Creates a programme or, given one, changes it. A new programme opens its
 * own page once it is created; a changed one stays here, says it is saved
 * and is passed to `onSaved`.
 */
export function ProgrammeForm({
  programme,
  onSaved,
}: {
  programme?: Programme;
  onSaved?: (programme: Programme) => void;
}) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState<Programme | undefined>(programme);
  const initial = saved ?? blank;
  const [title, setTitle] = useState(initial.title);
  const [summary, setSummary] = useState(initial.summary);
  const [description, setDescription] = useState(initial.description);
  const [status, setStatus] = useState<ProgrammeStatus>(initial.status);
  const [kind, setKind] = useState<ProgrammeKind>(initial.kind);
  const word = useWording();
  const [done, setDone] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);

  const drafts = saved?.draftsStarted ?? 0;

  const dirty =
    title !== initial.title ||
    summary !== initial.summary ||
    description !== initial.description ||
    status !== initial.status ||
    kind !== initial.kind;
  useLeaveGuard(dirty && createdId === null);

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (createdId !== null) navigate(programmePath(createdId));
  }, [createdId, navigate]);

  const opened = useOpened(saved);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const body = { title, summary, description, status, kind };
      if (saved === undefined) {
        setCreatedId((await call(createProgramme, { body })).id);
        return;
      }
      const result = await opened((options) =>
        call(updateProgramme, { params: { programmeId: saved.id }, body }, options),
      );
      setSaved(result);
      setTitle(result.title);
      setSummary(result.summary);
      setDescription(result.description);
      setStatus(result.status);
      setKind(result.kind);
      setDone(true);
      onSaved?.(result);
    }),
  );

  function edit(change: () => void) {
    setDone(false);
    change();
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="title"
        label="Title"
        hint="Applicants see this name, for example Community Spaces Fund."
        error={form.errorFor('title')}
      >
        <Input
          value={title}
          autoComplete="off"
          onChange={(event) => {
            edit(() => {
              setTitle(event.currentTarget.value);
            });
          }}
        />
      </FormField>
      <FormField
        id="summary"
        label="Summary"
        hint="One or two sentences that applicants read before they apply."
        error={form.errorFor('summary')}
      >
        <Input
          value={summary}
          autoComplete="off"
          onChange={(event) => {
            edit(() => {
              setSummary(event.currentTarget.value);
            });
          }}
        />
      </FormField>
      <FormField
        id="description"
        label="Description"
        optional
        hint="More about what the programme funds and who it is for. Leave a blank line between paragraphs."
        error={form.errorFor('description')}
      >
        <Textarea
          rows={6}
          value={description}
          onChange={(event) => {
            edit(() => {
              setDescription(event.currentTarget.value);
            });
          }}
        />
      </FormField>
      <RadioGroup
        id="status"
        name="status"
        legend="Status"
        value={status}
        options={statusOptions}
        error={form.errorFor('status')}
        onValueChange={(value) => {
          edit(() => {
            setStatus(value as ProgrammeStatus);
          });
        }}
      />
      {drafts > 0 && saved?.status === 'open' && status !== 'open' && (
        <Notice
          tone="warning"
          title={`${formatNumber(drafts)} ${drafts === 1 ? 'application is' : 'applications are'} started and not sent`}
        >
          Once you save, {drafts === 1 ? 'it cannot be submitted' : 'they cannot be submitted'}{' '}
          unless you open the programme again. The page of each application says so, but no email is
          sent.
        </Notice>
      )}
      <RadioGroup
        id="kind"
        name="kind"
        legend="Kind of programme"
        value={kind}
        options={kinds.map((value) => ({
          value,
          label: word(`kind.${value}`),
          hint: kindHints[value],
        }))}
        error={form.errorFor('kind')}
        onValueChange={(value) => {
          edit(() => {
            setKind(value as ProgrammeKind);
          });
        }}
      />
      <FormFooter
        save={saved === undefined ? 'Create programme' : 'Save programme'}
        pending={form.pending}
        back={saved === undefined ? 'Cancel' : 'Back to programme'}
        backTo={saved === undefined ? PROGRAMMES_PATH : programmePath(saved.id)}
        saved={done && 'Programme saved.'}
      />
    </form>
  );
}
