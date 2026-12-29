// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One volunteer: where they stand in each role and what it still asks for,
// what has been seen, the time they have given, how they were thanked, and
// every change to the record.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  ConfirmDialog,
  None,
  Section,
  count,
  counted,
  longMonth,
  shortMonth,
  useParam,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  formatDay,
  formatInstantDay,
  getVolunteerHistory,
  hoursText,
  recordVolunteerBack,
  removeEvidence,
  removeThanks,
  wholeHours,
} from '../contracts/index.ts';
import type { Evidence, Involvement, Readiness, Thanks, Volunteer } from '../contracts/index.ts';
import { loadVolunteerPage } from './loaders.ts';
import type { Choices } from './loaders.ts';
import { Gate } from './Page.tsx';
import {
  CLAIMS_PATH,
  crmPersonPath,
  HOURS_PATH,
  PEOPLE_PATH,
  responsePath,
  rolePath,
  VOLUNTEERS_PATH,
} from './paths.ts';
import { nameOf } from './PersonName.tsx';
import {
  AddRoleDialog,
  DetailsDialog,
  EvidenceDialog,
  LeaveDialog,
  MoveDialog,
  ThanksDialog,
} from './VolunteerDialogs.tsx';
import { evidenceStateWords, stageTones } from './words.ts';

type Asking =
  | { kind: 'move'; involvement: Involvement }
  | { kind: 'evidence'; evidence?: Evidence; requirementId?: string }
  | { kind: 'remove-evidence'; evidence: Evidence }
  | { kind: 'thanks' }
  | { kind: 'remove-thanks'; thanks: Thanks }
  | { kind: 'role' }
  | { kind: 'leave' }
  | { kind: 'back' }
  | { kind: 'details' };

function Needs({
  readiness,
  onRecord,
}: {
  readiness: readonly Readiness[];
  onRecord: ((requirementId: string) => void) | null;
}) {
  if (readiness.length === 0) {
    return <p className="text-body text-muted">This role asks for no references or checks.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {readiness.map((item) => (
        <li
          key={item.requirementId}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
        >
          <span className="flex min-w-0 flex-col">
            <span className="text-body text-ink">{item.name}</span>
            <span className="text-sm text-muted">
              {`${count(item.good)} of ${count(item.needed)} seen`}
              {item.lapsesOn !== null && `, good until ${formatDay(item.lapsesOn)}`}
            </span>
          </span>
          <span className="flex items-center gap-3">
            <Tag tone={item.met ? 'success' : 'warning'}>{item.met ? 'In place' : 'Missing'}</Tag>
            {!item.met && onRecord !== null && (
              <Button
                onClick={() => {
                  onRecord(item.requirementId);
                }}
              >
                Record <span className="sr-only">{item.name}</span>
              </Button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Moves({ involvement, timeZone }: { involvement: Involvement; timeZone: string }) {
  return (
    <ol className="flex flex-col gap-3 border-s border-divider ps-4">
      {involvement.moves.map((move) => (
        <li key={move.id} className="text-body text-ink">
          <span className="font-medium">
            {move.from === null ? move.to : `${move.from} to ${move.to}`}
          </span>
          <span className="block text-sm text-muted">
            {formatInstantDay(move.at, timeZone)}
            {`, ${move.by ?? (involvement.source === 'portal' ? 'by them, on the portal' : 'by someone no longer here')}`}
            {move.missing > 0 && `, with ${counted(move.missing, 'thing', 'things')} still missing`}
          </span>
          {move.note !== '' && <span className="mt-1 block whitespace-pre-line">{move.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function InvolvementPanel({
  involvement,
  open,
  ask,
}: {
  involvement: Involvement;
  /** Whether the member may change it now. */
  open: boolean;
  ask: (asking: Asking) => void;
}) {
  const timeZone = useTenantTimeZone();
  const forms = useCan('forms.responses.read');
  const ended = involvement.endedOn !== null;
  return (
    <Panel
      title={involvement.role.title}
      headingLevel="h3"
      actions={
        open &&
        !ended && (
          <Button
            onClick={() => {
              ask({ kind: 'move', involvement });
            }}
          >
            Move on<span className="sr-only">{`: ${involvement.role.title}`}</span>
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <SummaryList
          items={[
            {
              term: 'Stage',
              value: <Tag tone={stageTones[involvement.stage.kind]}>{involvement.stage.name}</Tag>,
            },
            {
              term: involvement.source === 'portal' ? 'Applied' : 'Added',
              value: `${formatInstantDay(involvement.createdAt, timeZone)}, ${involvement.source === 'portal' ? 'on the portal' : 'by staff'}`,
            },
            ...(involvement.startedOn === null
              ? []
              : [{ term: 'Started', value: formatDay(involvement.startedOn) }]),
            ...(involvement.endedOn === null
              ? []
              : [{ term: 'Ended', value: formatDay(involvement.endedOn) }]),
            ...(involvement.message === ''
              ? []
              : [
                  {
                    term: 'Their message',
                    value: <span className="whitespace-pre-line">{involvement.message}</span>,
                  },
                ]),
            ...(involvement.responseId !== null && involvement.formId !== null && forms
              ? [
                  {
                    term: 'Their answers',
                    value: (
                      <Link to={responsePath(involvement.formId, involvement.responseId)}>
                        Read what they sent
                      </Link>
                    ),
                  },
                ]
              : []),
            { term: 'Role', value: <Link to={rolePath(involvement.role.id)}>See the role</Link> },
          ]}
        />
        {!ended && (
          <div className="flex flex-col gap-1">
            <h4 className="text-body font-semibold text-ink">What the role asks for</h4>
            <Needs
              readiness={involvement.readiness}
              onRecord={
                open
                  ? (requirementId) => {
                      ask({ kind: 'evidence', requirementId });
                    }
                  : null
              }
            />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <h4 className="text-body font-semibold text-ink">How they got here</h4>
          <Moves involvement={involvement} timeZone={timeZone} />
        </div>
      </div>
    </Panel>
  );
}

function EvidenceTab({
  volunteer,
  open,
  ask,
}: {
  volunteer: Volunteer;
  open: boolean;
  ask: (asking: Asking) => void;
}) {
  const columns: readonly Column<Evidence>[] = [
    {
      key: 'what',
      header: 'What',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
          {row.requirement.name}
          {(row.level !== '' || row.detail !== '') && (
            <span className="block text-sm text-muted">
              {[row.level, row.detail].filter((part) => part !== '').join(', ')}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'state',
      header: 'Where it stands',
      cell: (row) =>
        row.replaced ? (
          <Tag tone="neutral">A later one took its place</Tag>
        ) : (
          <Tag tone={evidenceStateWords[row.state].tone}>{evidenceStateWords[row.state].label}</Tag>
        ),
    },
    {
      key: 'seen',
      header: 'Seen',
      cell: (row) =>
        row.seenOn === null ? (
          <None words="Not seen yet" />
        ) : (
          <span className="flex flex-col">
            {formatDay(row.seenOn)}
            {row.seenBy !== null && (
              <span className="text-sm text-muted">{`by ${row.seenBy}`}</span>
            )}
          </span>
        ),
    },
    {
      key: 'expires',
      header: 'Lapses',
      cell: (row) =>
        row.expiresOn === null ? <None words="Does not lapse" /> : formatDay(row.expiresOn),
    },
    ...(open
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Evidence) => (
              <span className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    ask({ kind: 'evidence', evidence: row });
                  }}
                >
                  Change <span className="sr-only">{row.requirement.name}</span>
                </Button>
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    ask({ kind: 'remove-evidence', evidence: row });
                  }}
                >
                  Remove <span className="sr-only">{row.requirement.name}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Section title="References and checks">
      <p className="max-w-prose text-body text-muted">
        That each was seen, by whom, its date and level. The certificate or reference itself is
        never kept here.
      </p>
      {open && (
        <div>
          <Button
            onClick={() => {
              ask({ kind: 'evidence' });
            }}
          >
            Record a reference or check
          </Button>
        </div>
      )}
      <DataTable
        caption="References, checks, training and agreements recorded"
        captionHidden
        columns={columns}
        rows={volunteer.evidence}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">Nothing has been asked for or seen yet.</p>}
      />
    </Section>
  );
}

function TimeTab({ volunteer }: { volunteer: Volunteer }) {
  const { figures } = volunteer;
  return (
    <Section title="Time given">
      <Stats
        label="Time given"
        items={[
          { label: 'Ever', value: wholeHours(figures.minutes), detail: 'Confirmed' },
          { label: 'Last twelve months', value: wholeHours(figures.minutesLastYear) },
          {
            label: 'Waiting to be confirmed',
            value: figures.minutesWaiting === 0 ? 'None' : hoursText(figures.minutesWaiting),
          },
          {
            label: 'Shifts they came to',
            value: count(figures.shiftsAttended),
            detail:
              figures.shiftsMissed === 0 ? undefined : `${count(figures.shiftsMissed)} missed`,
          },
        ]}
      />
      {figures.months.some(({ minutes }) => minutes > 0) && (
        <MonthColumns
          title="Confirmed time each month"
          series={[{ key: 'minutes', label: 'Confirmed', tone: 'success' }]}
          columns={figures.months.map(({ month, minutes }) => ({ month, values: { minutes } }))}
          format={wholeHours}
          formatMonth={shortMonth}
          nameMonth={longMonth}
        />
      )}
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        <li>
          <Link to={`${HOURS_PATH}?volunteer=${volunteer.id}`}>All their hours</Link>
        </li>
        <li>
          <Link to={`${CLAIMS_PATH}?volunteer=${volunteer.id}`}>Their expenses</Link>
        </li>
      </ul>
    </Section>
  );
}

function ThanksTab({
  volunteer,
  open,
  ask,
}: {
  volunteer: Volunteer;
  open: boolean;
  ask: (asking: Asking) => void;
}) {
  return (
    <Section title="Thank-yous">
      {open && (
        <div>
          <Button
            onClick={() => {
              ask({ kind: 'thanks' });
            }}
          >
            Thank them
          </Button>
        </div>
      )}
      {volunteer.thanks.length === 0 ? (
        <p className="text-body text-muted">No thank-yous recorded yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {volunteer.thanks.map((thanks) => (
            <li key={thanks.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
                <p className="font-medium text-ink">{thanks.kind}</p>
                <p className="text-sm text-muted">
                  {[
                    formatDay(thanks.givenOn),
                    ...(thanks.by === null ? [] : [`from ${thanks.by}`]),
                    thanks.shown ? 'they see it on the portal' : 'staff only',
                  ].join(', ')}
                </p>
                {thanks.message !== '' && (
                  <p className="max-w-prose whitespace-pre-line text-ink">{thanks.message}</p>
                )}
              </div>
              {open && (
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    ask({ kind: 'remove-thanks', thanks });
                  }}
                >
                  Remove{' '}
                  <span className="sr-only">{`${thanks.kind}, ${formatDay(thanks.givenOn)}`}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function History({ volunteerId }: { volunteerId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getVolunteerHistory, { params: { volunteerId }, query }),
    [volunteerId],
  );
  return <RecordHistory load={load} what="this volunteer" />;
}

function VolunteerView({ initial, choices }: { initial: Volunteer; choices: Choices }) {
  const manage = useCan('volunteers.records.manage');
  const crm = useCan('crm.records.read');
  const [volunteer, setVolunteer] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const { person } = volunteer;
  const left = volunteer.leftOn !== null;
  const open = manage && !left && person.current;
  useRecordTitle(nameOf(person));

  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: Volunteer) => {
    setVolunteer(next);
    setSaid(words);
    setAsking(null);
  };
  const dialog = { volunteer, choices, onClose: close };
  const now = volunteer.involvements.filter(({ endedOn }) => endedOn === null);
  const past = volunteer.involvements.filter(({ endedOn }) => endedOn !== null);
  // Until someone is taken on, the day they are on record from is the day they applied.
  const onlyApplied =
    now.length > 0 && past.length === 0 && now.every(({ stage }) => stage.kind === 'applying');

  return (
    <>
      <PageHeader
        title={nameOf(person)}
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'People', to: PEOPLE_PATH },
          { label: nameOf(person) },
        ]}
        eyebrow={
          left ? (
            <Tag tone="neutral">{`Left ${formatDay(volunteer.leftOn ?? '')}`}</Tag>
          ) : (
            // One tag for a stage, however many of their roles are at it.
            [...new Map(now.map(({ stage }) => [stage.id, stage])).values()].map((stage) => (
              <Tag key={stage.id} tone={stageTones[stage.kind]}>
                {stage.name}
              </Tag>
            ))
          )
        }
        description={
          <>
            {`${onlyApplied ? 'Applied on' : 'Volunteering since'} ${formatDay(volunteer.sinceOn)}. `}
            {person.current && person.personId !== null && crm && (
              <Link to={crmPersonPath(person.personId)}>Their record in CRM</Link>
            )}
          </>
        }
        actions={
          manage &&
          person.current && (
            <>
              {left ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    setAsking({ kind: 'back' });
                  }}
                >
                  Record that they are back
                </Button>
              ) : (
                <>
                  <Button
                    onClick={() => {
                      setAsking({ kind: 'role' });
                    }}
                  >
                    Add another role
                  </Button>
                  <Button
                    onClick={() => {
                      setAsking({ kind: 'details' });
                    }}
                  >
                    Change details
                  </Button>
                  <Button
                    onClick={() => {
                      setAsking({ kind: 'leave' });
                    }}
                  >
                    Record leaving
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      {!person.current && (
        <Notice tone="warning" title="This person is no longer on record">
          Their details were erased or their record was merged. What is left here holds no name.
        </Notice>
      )}
      {left && volunteer.leavingReason !== null && (
        <p className="text-body text-ink">{`Why they left: ${volunteer.leavingReason}`}</p>
      )}
      {volunteer.note !== '' && (
        <Notice title="Working note">
          <span className="whitespace-pre-line">{volunteer.note}</span>
        </Notice>
      )}
      <Tabs
        label="Volunteer sections"
        tabs={[
          {
            id: 'roles',
            label: 'Roles',
            content: (
              <div className="flex flex-col gap-stack">
                <Section title="Roles now">
                  {now.length === 0 ? (
                    <p className="text-body text-muted">In no role now.</p>
                  ) : (
                    now.map((involvement) => (
                      <InvolvementPanel
                        key={involvement.id}
                        involvement={involvement}
                        open={open}
                        ask={setAsking}
                      />
                    ))
                  )}
                </Section>
                {past.length > 0 && (
                  <Section title="Roles that have ended">
                    {past.map((involvement) => (
                      <InvolvementPanel
                        key={involvement.id}
                        involvement={involvement}
                        open={false}
                        ask={setAsking}
                      />
                    ))}
                  </Section>
                )}
              </div>
            ),
          },
          {
            id: 'evidence',
            label: 'References and checks',
            content: <EvidenceTab volunteer={volunteer} open={open} ask={setAsking} />,
          },
          { id: 'time', label: 'Time given', content: <TimeTab volunteer={volunteer} /> },
          {
            id: 'thanks',
            label: 'Thank-yous',
            content: (
              <ThanksTab volunteer={volunteer} open={manage && person.current} ask={setAsking} />
            ),
          },
          {
            id: 'history',
            label: 'History',
            content: <History key={volunteer.updatedAt} volunteerId={volunteer.id} />,
          },
        ]}
      />
      {asking?.kind === 'move' && (
        <MoveDialog
          {...dialog}
          involvement={asking.involvement}
          onSaved={saved('They have moved to another stage.')}
        />
      )}
      {asking?.kind === 'evidence' && (
        <EvidenceDialog
          {...dialog}
          {...(asking.evidence === undefined ? {} : { evidence: asking.evidence })}
          {...(asking.requirementId === undefined ? {} : { requirementId: asking.requirementId })}
          onSaved={saved('Recorded.')}
        />
      )}
      {asking?.kind === 'thanks' && (
        <ThanksDialog {...dialog} onSaved={saved('The thank-you is recorded.')} />
      )}
      {asking?.kind === 'role' && (
        <AddRoleDialog {...dialog} onSaved={saved('The role is added.')} />
      )}
      {asking?.kind === 'leave' && (
        <LeaveDialog {...dialog} onSaved={saved('Recorded that they have left.')} />
      )}
      {asking?.kind === 'details' && (
        <DetailsDialog {...dialog} onSaved={saved('Their details are saved.')} />
      )}
      {asking?.kind === 'back' && (
        <ConfirmDialog
          title={`Is ${nameOf(person)} back?`}
          description="Their hours and checks are as they were. Add the roles they are coming back to next."
          submit="Record that they are back"
          onClose={close}
          action={async () => {
            saved('They are back. Add the roles they are coming back to.')(
              await call(recordVolunteerBack, { params: { volunteerId: volunteer.id } }),
            );
          }}
        />
      )}
      {asking?.kind === 'remove-evidence' && (
        <ConfirmDialog
          title={`Remove ${asking.evidence.requirement.name}?`}
          description="Do this only for something recorded by mistake. The history keeps that it was removed."
          submit="Remove"
          tone="danger"
          onClose={close}
          action={async () => {
            saved('Removed.')(
              await call(removeEvidence, {
                params: { volunteerId: volunteer.id, evidenceId: asking.evidence.id },
              }),
            );
          }}
        />
      )}
      {asking?.kind === 'remove-thanks' && (
        <ConfirmDialog
          title="Remove this thank-you?"
          description="They will no longer see it on the portal."
          submit="Remove"
          tone="danger"
          onClose={close}
          action={async () => {
            saved('Removed.')(
              await call(removeThanks, {
                params: { volunteerId: volunteer.id, thanksId: asking.thanks.id },
              }),
            );
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadVolunteerPage, useParam('volunteerId'));
  return (
    <WhenLoaded state={state} label="Loading the volunteer" retry={retry}>
      {({ volunteer, choices }) => (
        <VolunteerView key={volunteer.id} initial={volunteer} choices={choices} />
      )}
    </WhenLoaded>
  );
}

export default function VolunteerPage() {
  return (
    <Gate permission="volunteers.records.read" title="Volunteer">
      <Loaded />
    </Gate>
  );
}
