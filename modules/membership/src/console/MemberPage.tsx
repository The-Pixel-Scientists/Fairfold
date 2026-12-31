// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One member: where they stand and what each term was, what they owe and
// have paid, the events they came to, what they have logged, and every
// change to the record.

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  buttonClassName,
  DataTable,
  Link,
  Meter,
  Notice,
  PageHeader,
  Panel,
  PermittedLink,
  RecordHistory,
  SaidNotice,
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
  LinkButton,
  money,
  None,
  PagedTable,
  Section,
  usePaged,
  useParam,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  downloadMemberCertificate,
  formatAmount,
  formatDay,
  formatInstantDay,
  getMembershipMemberHistory,
} from '../contracts/index.ts';
import type { Member, MemberChoices, MemberPlace, Term } from '../contracts/index.ts';
import { loadMember, loadMemberPage, pageOfCharges } from './loaders.ts';
import {
  AskMoneyDialog,
  DetailsDialog,
  GradeDialog,
  LapseDialog,
  LeaveDialog,
  RenewDialog,
} from './MemberDialogs.tsx';
import { Gate } from './Page.tsx';
import {
  crmOrganisationPath,
  crmPersonPath,
  eventPath,
  memberDevelopmentPath,
  MEMBERS_PATH,
  MEMBERSHIP_PATH,
  NEW_MEMBER_PATH,
} from './paths.ts';
import { applicationColumns, chargeColumns } from './tables.tsx';
import {
  nameOf,
  noticeStatusWords,
  noticeWords,
  standingWords,
  termWords,
  useAttendanceWord,
} from './words.ts';

type Asking = 'renew' | 'lapse' | 'grade' | 'leave' | 'details' | 'money';

const termColumns: readonly Column<Term>[] = [
  { key: 'grade', header: 'Grade', rowHeader: true, cell: (row) => row.grade.name },
  { key: 'from', header: 'From', cell: (row) => formatDay(row.startsOn) },
  {
    key: 'to',
    header: 'To',
    cell: (row) => (row.endsOn === null ? 'For life' : formatDay(row.endsOn)),
  },
];

function Belonging({ member }: { member: Member }) {
  const timeZone = useTenantTimeZone();
  return (
    <div className="flex flex-col gap-stack">
      <Panel title="Where they stand">
        <SummaryList
          items={[
            { term: 'Grade', value: member.grade.name },
            { term: 'Paid', value: termWords(member) },
            {
              term: 'Joined',
              value: member.joinedOn === null ? 'Not yet' : formatDay(member.joinedOn),
            },
            ...(member.endedOn === null
              ? []
              : [
                  {
                    term: 'Ended',
                    value: `${formatDay(member.endedOn)}${member.leavingReason === null ? '' : `: ${member.leavingReason}`}`,
                  },
                ]),
            ...(member.postNominals === ''
              ? []
              : [{ term: 'May use after their name', value: member.postNominals }]),
            {
              term: 'In the directory',
              value: member.listed ? 'Yes, they chose to be' : 'No',
            },
          ]}
        />
      </Panel>
      {member.party.kind === 'organisation' && (
        <Panel title="Who looks after it">
          {member.contacts.length === 0 ? (
            <p className="text-body text-ink">
              Nobody. Choose one of the organisation’s contacts in Change details, or no email about
              this membership can be sent.
            </p>
          ) : (
            <ul className="flex flex-col gap-2 text-body text-ink">
              {member.contacts.map(({ personId, name, current }) => (
                <li key={personId} className="flex flex-wrap items-center gap-2">
                  {current ? (
                    <PermittedLink permission="crm.records.read" to={crmPersonPath(personId)}>
                      {name ?? 'Someone with no name'}
                    </PermittedLink>
                  ) : (
                    (name ?? 'Someone no longer on record')
                  )}
                  {!current && <Tag tone="warning">No longer a contact</Tag>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
      <Section title="Terms">
        <DataTable
          caption="Every term, newest first"
          captionHidden
          columns={termColumns}
          rows={member.terms}
          rowKey={(row) => row.id}
          empty={<p className="text-body text-muted">Their first term has not started.</p>}
        />
      </Section>
      {member.applications.length > 0 && (
        <Section title="Applications">
          <DataTable
            caption="What they have applied for, newest first"
            captionHidden
            columns={applicationColumns(timeZone)}
            rows={member.applications}
            rowKey={(row) => row.id}
          />
        </Section>
      )}
    </div>
  );
}

const ownCharges = chargeColumns(false);

function Money({ member }: { member: Member }) {
  const paged = usePaged(pageOfCharges, JSON.stringify({ member: member.id }));
  return (
    <Section title="Money">
      <Stats
        label="What they owe"
        items={[
          { label: 'Still to pay', value: money(member.owedMinor, member.currency) },
          { label: 'Of that, late', value: money(member.overdueMinor, member.currency) },
        ]}
      />
      <PagedTable
        paged={paged}
        label="Loading what they were asked for"
        caption="What they were asked for, newest first"
        columns={ownCharges}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">They have not been asked for anything.</p>}
      />
    </Section>
  );
}

function Events({ member }: { member: Member }) {
  const attended = useAttendanceWord();
  const columns: readonly Column<MemberPlace>[] = [
    {
      key: 'event',
      header: 'Event',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
          <Link to={eventPath(row.eventId)}>{row.title}</Link>
        </span>
      ),
    },
    { key: 'day', header: 'Day', cell: (row) => formatDay(row.startsOn) },
    ...(member.party.kind === 'organisation'
      ? [
          {
            key: 'who',
            header: 'Who',
            cell: (row: MemberPlace) => row.person ?? <None words="No longer on record" />,
          },
        ]
      : []),
    {
      key: 'came',
      header: 'Did they come?',
      cell: (row) =>
        row.cancelled ? (
          <Tag tone="neutral">Cancelled</Tag>
        ) : row.attendance === null ? (
          <None words="Not recorded" />
        ) : (
          attended(row.attendance)
        ),
    },
  ];
  return (
    <Section title="Events">
      <DataTable
        caption="The latest events they had a place at"
        captionHidden
        columns={columns}
        rows={member.places}
        rowKey={(row) => row.id}
        empty={
          <p className="text-body text-muted">They have not had a place at an event for members.</p>
        }
      />
    </Section>
  );
}

function Development({
  memberId,
  development,
}: {
  memberId: string;
  development: NonNullable<Member['development']>;
}) {
  const read = useCan('membership.development.read');
  const { done, target, unit } = development;
  return (
    <Section title="Professional development">
      {target === null ? (
        <p className="text-body text-ink">
          {`${formatAmount(done, unit)} logged this year. Their grade has no target.`}
        </p>
      ) : (
        <div className="max-w-xl">
          <Meter
            label="Logged this year"
            value={Math.min(done, target)}
            max={target}
            valueText={`${formatAmount(done, unit)} of ${formatAmount(target, unit)}`}
            tone={done >= target ? 'success' : 'accent'}
          />
        </div>
      )}
      {read && (
        <p>
          <Link to={memberDevelopmentPath(memberId)}>Read their plan and what they did</Link>
        </p>
      )}
    </Section>
  );
}

function Emails({ member }: { member: Member }) {
  const timeZone = useTenantTimeZone();
  return (
    <Section title="Emails">
      <p className="max-w-prose text-body text-muted">
        Each says there is news and links to the portal. None says what the news is.
      </p>
      <DataTable
        caption="The latest emails about this membership"
        captionHidden
        columns={[
          {
            key: 'about',
            header: 'About',
            rowHeader: true,
            cell: (row) => noticeWords[row.kind] ?? row.kind,
          },
          { key: 'at', header: 'Day', cell: (row) => formatInstantDay(row.at, timeZone) },
          {
            key: 'status',
            header: 'What happened',
            cell: (row) => {
              const { label, tone } = noticeStatusWords[row.status];
              return <Tag tone={tone}>{label}</Tag>;
            },
          },
        ]}
        rows={member.emails}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">No email has been sent yet.</p>}
      />
    </Section>
  );
}

function History({ memberId, currency }: { memberId: string; currency: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) =>
      call(getMembershipMemberHistory, { params: { memberId }, query }),
    [memberId],
  );
  return <RecordHistory load={load} what="this member" currency={currency} />;
}

/** What a member of staff may do now, as buttons, the likeliest first. */
function Actions({ member, ask }: { member: Member; ask: (asking: Asking) => void }) {
  const manage = useCan('membership.records.manage');
  const collect = useCan('membership.money.manage');
  if (!member.party.current) return null;
  const belongs = member.status === 'member';
  const buttons: readonly (readonly [Asking, string])[] = [
    ...(manage && member.canRenew ? ([['renew', 'Ask them to renew']] as const) : []),
    ...(manage && (member.standing === 'over' || member.standing === 'late')
      ? ([['lapse', 'Let membership lapse']] as const)
      : []),
    ...(collect && belongs ? ([['money', 'Ask for a payment']] as const) : []),
    ...(manage && belongs
      ? ([
          ['grade', 'Change grade'],
          ['leave', 'Record leaving'],
        ] as const)
      : []),
    ...(manage ? ([['details', 'Change details']] as const) : []),
  ];
  return (
    <>
      {buttons.map(([kind, label], index) => (
        <Button
          key={kind}
          variant={
            kind === 'lapse'
              ? 'dangerOutline'
              : index === 0 && (kind === 'renew' || kind === 'money')
                ? 'primary'
                : 'secondary'
          }
          onClick={() => {
            ask(kind);
          }}
        >
          {label}
        </Button>
      ))}
      {manage && (member.status === 'lapsed' || member.status === 'left') && (
        <LinkButton to={NEW_MEMBER_PATH}>Bring them back</LinkButton>
      )}
      {member.certificate && (
        <a
          href={`${apiBasePath}${downloadMemberCertificate.path.replace(':memberId', member.id)}`}
          download
          className={buttonClassName('secondary')}
        >
          Download certificate (PDF)
        </a>
      )}
    </>
  );
}

function MemberView({ initial, choices }: { initial: Member; choices: MemberChoices }) {
  const crm = useCan('crm.records.read');
  const [member, setMember] = useState(initial);
  const [round, setRound] = useState(0);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const { party } = member;
  const name = nameOf(party);
  useRecordTitle(name);

  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: Member) => {
    setMember(next);
    setRound(round + 1);
    setSaid(words);
    setAsking(null);
  };
  const one = { member, choices, onClose: close };
  /** The dialogs for several members answer with counts, so the member is read again. */
  const several = {
    memberIds: [member.id],
    onClose: close,
    onSaved: (words: string) => {
      void loadMember(member.id).then(saved(words), () => {
        saved(words)(member);
      });
    },
  };
  const { label, tone } = standingWords[member.standing];
  return (
    <>
      <PageHeader
        title={name}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Members', to: MEMBERS_PATH },
          { label: name },
        ]}
        eyebrow={
          <>
            <Tag tone={tone}>{label}</Tag>
            {member.owedMinor > 0 && (
              <Tag tone={member.overdueMinor > 0 ? 'danger' : 'warning'}>
                {`Owes ${money(member.owedMinor, member.currency)}`}
              </Tag>
            )}
          </>
        }
        description={
          <>
            {member.number !== null && `Member number ${member.number}. `}
            {party.current && crm && (
              <Link
                to={
                  party.kind === 'person' ? crmPersonPath(party.id) : crmOrganisationPath(party.id)
                }
              >
                Their record in CRM
              </Link>
            )}
          </>
        }
        actions={<Actions member={member} ask={setAsking} />}
      />
      <SaidNotice>{said}</SaidNotice>
      {!party.current && (
        <Notice tone="warning" title="This member is no longer on record">
          Their details were erased or their record was merged. What is left here holds no name.
        </Notice>
      )}
      {party.current && member.clearedOn !== null && (
        <Notice title="What they wrote has been cleared">
          {`Its time was up, so it went on ${formatDay(member.clearedOn)}. Their grade, dates and payments stay.`}
        </Notice>
      )}
      {member.renewalAsked && member.status === 'member' && (
        <Notice title="They have been asked to renew">
          Their next term starts once it is paid. The amount is under Money.
        </Notice>
      )}
      {member.note !== '' && (
        <Notice title="Working note">
          <span className="whitespace-pre-line">{member.note}</span>
        </Notice>
      )}
      <Tabs
        label="Member sections"
        tabs={[
          { id: 'membership', label: 'Membership', content: <Belonging member={member} /> },
          { id: 'money', label: 'Money', content: <Money key={round} member={member} /> },
          { id: 'events', label: 'Events', content: <Events member={member} /> },
          ...(member.development === null
            ? []
            : [
                {
                  id: 'development',
                  label: 'Development',
                  content: <Development memberId={member.id} development={member.development} />,
                },
              ]),
          { id: 'emails', label: 'Emails', content: <Emails member={member} /> },
          {
            id: 'history',
            label: 'History',
            content: <History key={round} memberId={member.id} currency={member.currency} />,
          },
        ]}
      />
      {asking === 'renew' && <RenewDialog {...several} />}
      {asking === 'lapse' && <LapseDialog {...several} />}
      {asking === 'money' && <AskMoneyDialog {...several} choices={choices} />}
      {asking === 'grade' && <GradeDialog {...one} onSaved={saved('Their grade is changed.')} />}
      {asking === 'leave' && (
        <LeaveDialog {...one} onSaved={saved('Recorded that they are leaving.')} />
      )}
      {asking === 'details' && (
        <DetailsDialog {...one} onSaved={saved('Their details are saved.')} />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadMemberPage, useParam('memberId'));
  return (
    <WhenLoaded state={state} label="Loading the member" retry={retry}>
      {({ member, choices }) => <MemberView key={member.id} initial={member} choices={choices} />}
    </WhenLoaded>
  );
}

export default function MemberPage() {
  return (
    <Gate permission="membership.records.read" title="Member">
      <Loaded />
    </Gate>
  );
}
