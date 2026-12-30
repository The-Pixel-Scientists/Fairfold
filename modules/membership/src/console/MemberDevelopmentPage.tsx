// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One member's year: what they planned, what they did and learned, and the
// evidence they added. Opening it is recorded.

import { apiBasePath } from '@pixel-scientists/domain/api';
import { fileTypeLabels } from '@pixel-scientists/domain/files';
import {
  HorizontalBars,
  PageHeader,
  Panel,
  Tag,
  useLoad,
  useRecordTitle,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import { FilterSelect, Section, useFilters, useParam } from '@pixel-scientists/ui/tool';

import {
  downloadMemberEvidence,
  formatAmount,
  formatDay,
  formatDevelopmentYear,
} from '../contracts/index.ts';
import type { Activity, DevelopmentYear, Goal, Member } from '../contracts/index.ts';
import { Progress, yearLabel, yearsTo } from './development.tsx';
import { loadMemberDevelopment } from './loaders.ts';
import { Gate } from './Page.tsx';
import { DEVELOPMENT_PATH, memberPath, MEMBERS_PATH, MEMBERSHIP_PATH } from './paths.ts';
import { nameOf, NO_WORDS } from './words.ts';

const known = { year: (value: string) => /^20\d\d$/.test(value) };

const evidenceHref = (memberId: string, fileId: string) =>
  `${apiBasePath}${downloadMemberEvidence.path
    .replace(':memberId', memberId)
    .replace(':fileId', fileId)}`;

function Goals({ goals }: { goals: readonly Goal[] }) {
  if (goals.length === 0) return <p className="text-body text-muted">They set no goals.</p>;
  return (
    <ol className="flex flex-col divide-y divide-divider">
      {goals.map((goal) => (
        <li key={goal.id} className="flex flex-col gap-1 py-3 text-body text-ink">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{goal.words || NO_WORDS}</span>
            {goal.doneOn === null ? (
              <Tag tone="neutral">
                {goal.dueOn === null ? 'To do' : `By ${formatDay(goal.dueOn)}`}
              </Tag>
            ) : (
              <Tag tone="success">{`Done ${formatDay(goal.doneOn)}`}</Tag>
            )}
          </span>
          {goal.how !== '' && <span className="whitespace-pre-line text-muted">{goal.how}</span>}
          {goal.cameOfIt !== '' && <span className="whitespace-pre-line">{goal.cameOfIt}</span>}
        </li>
      ))}
    </ol>
  );
}

function Activities({
  memberId,
  activities,
  unit,
}: {
  memberId: string;
  activities: readonly Activity[];
  unit: string;
}) {
  if (activities.length === 0) {
    return <p className="text-body text-muted">They logged nothing in this year.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-divider border-y border-divider">
      {activities.map((activity) => (
        <li key={activity.id} className="flex flex-col gap-1 py-4 text-body text-ink">
          <span className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium">{activity.title || NO_WORDS}</span>
            <span className="tabular-nums">{formatAmount(activity.amount, unit)}</span>
          </span>
          <span className="text-sm text-muted">
            {`${formatDay(activity.doneOn)}, ${activity.kind.name}${activity.fromEvent ? ', at one of your events' : ''}`}
          </span>
          {activity.learned !== '' && (
            <span className="max-w-prose whitespace-pre-line">{activity.learned}</span>
          )}
          {activity.files.length > 0 && (
            <ul className="mt-1 flex flex-col gap-1">
              {activity.files.map((file) => (
                <li key={file.id}>
                  <a
                    className="break-all text-link underline"
                    href={evidenceHref(memberId, file.id)}
                    download
                  >
                    {file.name}
                  </a>
                  <span className="text-sm text-muted">{` ${fileTypeLabels[file.type]}`}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function YearView({ member, development }: { member: Member; development: DevelopmentYear }) {
  const [filters, change] = useFilters(known);
  const { startsOn, endsOn, done, target, unit, byKind, plan, activities } = development;
  const name = nameOf(member.party);
  useRecordTitle(`${name}: professional development`);
  // The years offered run from this one, whichever is showing.
  const now = Number(useTenantToday().slice(0, 4));
  const showing = Number(startsOn.slice(0, 4));
  const newest = `${String(Math.max(now, showing))}${startsOn.slice(4)}`;
  return (
    <>
      <PageHeader
        title={`${name}: professional development`}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Members', to: MEMBERS_PATH },
          { label: name, to: memberPath(member.id) },
          { label: 'Development', to: DEVELOPMENT_PATH },
        ]}
        description={`${member.grade.name}, ${formatDevelopmentYear(startsOn, endsOn)}. That you opened this is recorded.`}
      />
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Year"
          all="The current year"
          value={filters.year}
          options={yearsTo(newest).map((year) => ({
            value: String(year),
            label: yearLabel(year, startsOn),
          }))}
          onChange={(year) => {
            change({ year });
          }}
        />
      </div>
      <Panel title="So far">
        <div className="flex max-w-xl flex-col gap-5">
          <Progress done={done} target={target} unit={unit} label="Logged in the year" />
          {byKind.length > 0 && (
            <HorizontalBars
              series={[{ name: 'Logged', fill: 'fill-accent' }]}
              max={Math.max(1, ...byKind.map(({ amount }) => amount))}
              rows={byKind.map(({ kind, amount }) => ({
                key: kind,
                label: kind,
                values: [{ value: amount, text: formatAmount(amount, unit) }],
              }))}
            />
          )}
        </div>
      </Panel>
      <Panel title="Their plan">
        {plan === null ? (
          <p className="text-body text-muted">They have not written a plan for this year.</p>
        ) : (
          <div className="flex flex-col gap-5">
            {plan.aims !== '' && (
              <p className="max-w-prose whitespace-pre-line text-body text-ink">{plan.aims}</p>
            )}
            <Goals goals={plan.goals} />
            {plan.lookingBack !== '' && (
              <div className="flex flex-col gap-1">
                <h3 className="text-body font-semibold text-ink">Looking back</h3>
                <p className="max-w-prose whitespace-pre-line text-body text-ink">
                  {plan.lookingBack}
                </p>
              </div>
            )}
          </div>
        )}
      </Panel>
      <Section title="What they did">
        <Activities memberId={member.id} activities={activities} unit={unit} />
      </Section>
    </>
  );
}

function Loaded() {
  const memberId = useParam('memberId');
  const [filters] = useFilters(known);
  const { state, retry } = useLoad(loadMemberDevelopment, `${memberId} ${filters.year ?? ''}`);
  return (
    <WhenLoaded state={state} label="Loading their year" retry={retry}>
      {({ member, development }) => <YearView member={member} development={development} />}
    </WhenLoaded>
  );
}

export default function MemberDevelopmentPage() {
  return (
    <Gate permission="membership.development.read" title="Professional development">
      <Loaded />
    </Gate>
  );
}
