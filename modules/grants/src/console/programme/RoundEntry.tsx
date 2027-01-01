// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may enter a round (#194), as a tab of the round's page: open to all or
// only to invited organisations, the round of expressions of interest that
// feeds it, how long a declined organisation waits, and the invitations,
// both those staff make and those an accepted expression of interest makes.
// A round can instead be for individuals applying as themselves (#209),
// optionally naming an organisation that hosts their work.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ConfirmButton,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  LongText,
  Panel,
  RadioGroup,
  SaidNotice,
  Select,
  Stats,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  getRoundEntry,
  inviteToRound,
  MAX_REFEREES_WANTED,
  revokeInvitation,
  roundAccesses,
  roundApplicants,
  roundHosts,
  setRoundEntry,
} from '../../contracts/index.ts';
import type {
  Invitation,
  RoundAccess,
  RoundApplicants,
  RoundEntry,
  RoundHost,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { PartyPicker } from '../partners/PartyPicker.tsx';
import { REFERENCE_QUESTIONS_PATH } from '../references/paths.ts';
import { submissionPath } from '../submissions/paths.ts';
import { None, Section } from './Page.tsx';
import { roundPath } from './paths.ts';

const loadEntry = (roundId: string) => call(getRoundEntry, { params: { roundId } });

const accessWords: Record<RoundAccess, { label: string; hint: string }> = {
  open: { label: 'Any organisation', hint: 'Anyone signed in to the portal can apply.' },
  invited: {
    label: 'Only organisations you invite',
    hint: 'The round is hidden from everyone else, including the public list of open rounds.',
  },
};

const applicantWords: Record<RoundApplicants, { label: string; hint: string }> = {
  organisations: {
    label: 'Organisations',
    hint: 'A contact applies on behalf of a charity, company or other organisation.',
  },
  individuals: {
    label: 'Individuals',
    hint: 'People apply in their own name, such as for a fellowship, bursary or prize. Open to everyone.',
  },
};

const hostWords: Record<RoundHost, { label: string; hint: string }> = {
  none: { label: 'Do not ask', hint: 'Applicants apply on their own.' },
  optional: {
    label: 'Ask, but let them leave it out',
    hint: 'Applicants can name the organisation hosting their work.',
  },
  required: {
    label: 'Ask, and require one',
    hint: 'Every applicant names the organisation hosting their work, such as a university.',
  },
};

function Rules({
  roundId,
  entry,
  onSaved,
}: {
  roundId: string;
  entry: RoundEntry;
  onSaved: (next: RoundEntry) => void;
}) {
  const canManage = useCan('grants.programmes.manage');
  const [access, setAccess] = useState<RoundAccess>(entry.access);
  const [applicants, setApplicants] = useState<RoundApplicants>(
    entry.applicants ?? 'organisations',
  );
  const [host, setHost] = useState<RoundHost>(entry.host ?? 'none');
  const individuals = applicants === 'individuals';
  const [interest, setInterest] = useState(entry.interestRound?.id ?? '');
  const [months, setMonths] = useState(
    entry.reapplyAfterMonths === null ? '' : String(entry.reapplyAfterMonths),
  );
  const [referees, setReferees] = useState(String(entry.refereesWanted ?? 0));
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const opened = useOpened({ updatedAt: entry.updatedAt ?? null });

  async function save() {
    setProblem('');
    setNotice('');
    const typed = months.trim();
    if (typed !== '' && !/^\d{1,3}$/.test(typed)) {
      setProblem('Enter a whole number of months from 1 to 120, or leave it empty.');
      return;
    }
    try {
      const body = {
        // A round for individuals is open to everyone.
        access: individuals ? ('open' as const) : access,
        interestRoundId: individuals || interest === '' ? null : interest,
        reapplyAfterMonths: typed === '' ? null : Number(typed),
        applicants,
        host: individuals ? host : ('none' as const),
        refereesWanted: Number(referees),
      };
      const next = await opened((options) =>
        call(setRoundEntry, { params: { roundId }, body }, options),
      );
      onSaved(next);
      setNotice('Saved. Applicants see the change straight away.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  return (
    <Panel>
      <form
        noValidate
        className="flex max-w-2xl flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <RadioGroup
          id="applicants"
          name="applicants"
          legend="Who applies"
          hint="This cannot change once applications have started."
          value={applicants}
          options={roundApplicants.map((value) => ({ value, ...applicantWords[value] }))}
          onValueChange={(value) => {
            const found = roundApplicants.find((option) => option === value);
            if (found !== undefined) setApplicants(found);
          }}
        />
        {individuals ? (
          <RadioGroup
            id="host"
            name="host"
            legend="Ask for a host organisation"
            value={host}
            options={roundHosts.map((value) => ({ value, ...hostWords[value] }))}
            onValueChange={(value) => {
              const found = roundHosts.find((option) => option === value);
              if (found !== undefined) setHost(found);
            }}
          />
        ) : (
          <RadioGroup
            id="access"
            name="access"
            legend="Who can apply"
            value={access}
            options={roundAccesses.map((value) => ({ value, ...accessWords[value] }))}
            onValueChange={(value) => {
              const found = roundAccesses.find((option) => option === value);
              if (found !== undefined) setAccess(found);
            }}
          />
        )}
        {!individuals && (
          <FormField
            id="interestRoundId"
            label="Expressions of interest (optional)"
            hint={
              entry.roundChoices.length === 0
                ? 'Add a round of expressions of interest to this programme to choose it here.'
                : 'Organisations whose expression of interest in this round is accepted and released are invited here.'
            }
          >
            <Select
              value={interest}
              onChange={(event) => {
                setInterest(event.currentTarget.value);
              }}
            >
              <option value="">None</option>
              {entry.roundChoices.map((round) => (
                <option key={round.id} value={round.id}>
                  {round.title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField
          id="reapplyAfterMonths"
          label={`Months before a declined ${individuals ? 'applicant' : 'organisation'} applies again (optional)`}
          hint="Counted from when a decision not to fund it in this programme was released. Leave empty for no wait."
        >
          <Input
            inputMode="numeric"
            className="max-w-32"
            value={months}
            onChange={(event) => {
              setMonths(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="refereesWanted"
          label="Referees each applicant names"
          hint="They name people who can speak for them before they send their application. Nobody is emailed until you ask for a reference."
        >
          <Select
            className="max-w-32"
            value={referees}
            onChange={(event) => {
              setReferees(event.currentTarget.value);
            }}
          >
            {Array.from({ length: MAX_REFEREES_WANTED + 1 }, (_, count) => (
              <option key={count} value={String(count)}>
                {count === 0 ? 'None' : String(count)}
              </option>
            ))}
          </Select>
        </FormField>
        {referees !== '0' && (
          <p className="-mt-3 text-sm text-muted">
            {Number(referees) > (entry.refereesWanted ?? 0) &&
              'Applications already started need them too before they are sent. Ones already sent do not. '}
            What a referee is asked is in{' '}
            <Link to={REFERENCE_QUESTIONS_PATH}>Reference questions</Link>.
          </p>
        )}
        {canManage && (
          <div>
            <Button type="submit" variant="primary">
              Save who can apply
            </Button>
          </div>
        )}
        <SaidNotice>{notice}</SaidNotice>
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
      </form>
    </Panel>
  );
}

function Invitations({
  roundId,
  entry,
  onChange,
}: {
  roundId: string;
  entry: RoundEntry;
  onChange: (next: RoundEntry) => void;
}) {
  // The day each fell on where the organisation is, not the day in UTC.
  const tenantDay = useTenantDay();
  const day = (iso: string) => formatDate(tenantDay(iso));
  const canManage = useCan('grants.programmes.manage');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');

  async function run(action: () => Promise<RoundEntry>, done: string) {
    setProblem('');
    setNotice('');
    try {
      onChange(await action());
      setNotice(done);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  const columns: readonly Column<Invitation>[] = [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.organisation.name === '' ? 'A removed organisation' : row.organisation.name}
          {!row.organisation.current && <Tag>Merged or erased</Tag>}
        </span>
      ),
    },
    {
      key: 'state',
      header: 'State',
      cell: (row) =>
        row.revokedAt !== null ? (
          <Tag>Withdrawn {day(row.revokedAt)}</Tag>
        ) : row.applied ? (
          <Tag tone="success">Applied</Tag>
        ) : (
          <Tag tone="info">Invited</Tag>
        ),
    },
    {
      key: 'invited',
      header: 'Invited',
      cell: (row) =>
        `${day(row.invitedAt)}${row.invitedBy.name ? ` by ${row.invitedBy.name}` : ''}`,
    },
    {
      key: 'note',
      header: 'Note',
      cell: (row) =>
        row.note === '' ? (
          <None />
        ) : (
          <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
            <LongText as="span" lines={3} label="the note">
              {row.note}
            </LongText>
          </span>
        ),
    },
    {
      key: 'action',
      header: <span className="sr-only">Action</span>,
      cell: (row) =>
        canManage &&
        row.revokedAt === null && (
          // The organisation's link stops working and it has to be invited again, so this asks first.
          <ConfirmButton
            label="Withdraw"
            about={`the invitation to ${row.organisation.name}`}
            title="Withdraw this invitation?"
            detail={`${row.organisation.name} can no longer apply to this round with it. To let them apply after all, invite them again.`}
            submit="Withdraw invitation"
            action={() => call(revokeInvitation, { params: { roundId, invitationId: row.id } })}
            onDone={(next) => {
              setProblem('');
              onChange(next);
              setNotice('Invitation withdrawn.');
            }}
          />
        ),
    },
  ];

  return (
    <Section title="Invitations">
      {canManage && (
        <div className="max-w-xl">
          <PartyPicker
            label="Invite an organisation"
            hint="Search CRM by name. Choose from the results to invite it."
            kind="party.organisation"
            onPick={(found) => {
              void run(
                () =>
                  call(inviteToRound, {
                    params: { roundId },
                    body: { organisationId: found.id, note: '' },
                  }),
                `${found.label} is invited.`,
              );
            }}
          />
        </div>
      )}
      <SaidNotice>{notice}</SaidNotice>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <DataTable
        caption="Invitations, one row for each invitation"
        captionHidden
        columns={columns}
        rows={entry.invitations}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="No one invited yet" headingLevel="h3">
            <p>
              {entry.access === 'invited'
                ? 'Invite organisations here, or feed the round from expressions of interest.'
                : 'The round is open to all, so invitations are only a record until you limit it.'}
            </p>
          </EmptyState>
        }
      />
    </Section>
  );
}

function FromInterest({ entry }: { entry: RoundEntry }) {
  if (entry.interestRound === null) return null;
  return (
    <Section title={`Accepted in ${entry.interestRound.title}`}>
      {entry.fromInterest.length === 0 ? (
        <p className="text-body text-muted">
          No expression of interest has been accepted and released yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {entry.fromInterest.map((row) => (
            <li key={row.submissionId} className="flex flex-wrap items-center gap-2 text-body">
              <Link to={submissionPath(row.submissionId)}>
                {row.organisation.name === '' ? 'A removed organisation' : row.organisation.name}
              </Link>
              {row.applied ? <Tag tone="success">Applied</Tag> : <Tag tone="info">Invited</Tag>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The round's entry rules and invitations, with the figures first. */
export function RoundEntryTab({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadEntry, roundId);
  const [changed, setChanged] = useState<RoundEntry | null>(null);
  return (
    <WhenLoaded state={state} label="Loading who can apply" retry={retry}>
      {(loaded) => {
        const entry = changed ?? loaded;
        const standing = entry.invitations.filter((row) => row.revokedAt === null);
        const applied =
          standing.filter((row) => row.applied).length +
          entry.fromInterest.filter((row) => row.applied).length;
        return (
          <div className="flex flex-col gap-6">
            <Stats
              label="Entry figures"
              items={[
                {
                  label: 'Who can apply',
                  value: (
                    <span className="text-lg">
                      {entry.applicants === 'individuals'
                        ? 'Individuals'
                        : accessWords[entry.access].label}
                    </span>
                  ),
                  detail:
                    entry.reapplyAfterMonths === null
                      ? undefined
                      : `Declined ${entry.applicants === 'individuals' ? 'applicants' : 'organisations'} wait ${String(entry.reapplyAfterMonths)} months`,
                },
                {
                  label: 'Invited',
                  value: standing.length + entry.fromInterest.length,
                  detail:
                    entry.fromInterest.length > 0
                      ? `${String(entry.fromInterest.length)} from expressions of interest`
                      : undefined,
                },
                { label: 'Invited and applied', value: applied },
              ]}
            />
            {entry.feeds.length > 0 && (
              <p className="text-body text-ink">
                Accepted expressions of interest here are invited to{' '}
                {entry.feeds.map((round, index) => (
                  <span key={round.id}>
                    {index > 0 && ', '}
                    <Link to={roundPath(round.id)}>{round.title}</Link>
                  </span>
                ))}
                .
              </p>
            )}
            <Rules roundId={roundId} entry={entry} onSaved={setChanged} />
            {entry.applicants === 'individuals' ? null : (
              <>
                <FromInterest entry={entry} />
                <Invitations roundId={roundId} entry={entry} onChange={setChanged} />
              </>
            )}
          </div>
        );
      }}
    </WhenLoaded>
  );
}
