// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Button, LongText, Notice, PageHeader, Panel, SummaryList } from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { calendarDateIn, getBreach } from '../../contracts/index.ts';
import type { Breach } from '../../contracts/index.ts';
import { useNow, useRegulator, useRead, useZone } from '../hooks.ts';
import { loadMembers } from '../loaders.ts';
import { Reading } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import {
  breachClockText,
  categoryLabel,
  deadlinePassed,
  enteredText,
  formatMoment,
  lateWords,
  methodWords,
  riskWords,
} from '../words.ts';
import { AssessDialog } from './AssessDialog.tsx';
import { BreachDialog } from './BreachDialog.tsx';
import { IcoDialog, SubjectsDialog } from './NotifyDialogs.tsx';

const loadBreach = (breachId: string) => call(getBreach, { params: { breachId } });

type Dialog = 'details' | 'assess' | 'ico' | 'subjects';

function BreachDetail({
  breach,
  onChange,
}: {
  breach: Breach;
  onChange: (breach: Breach) => void;
}) {
  const zone = useZone();
  const now = useNow();
  const regulator = useRegulator();
  const team = useRead(loadMembers);
  const members = team.state.status === 'ready' ? team.state.value : null;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => {
    setDialog(null);
  };

  const { icoNotification, subjectNotification, assessments } = breach;
  const open = icoNotification === null;
  // The current assessment is the last one recorded.
  const icoNeeded = assessments.at(-1)?.notifyIco ?? null;
  const notNeeded = open && icoNeeded === false;
  const passed = open && !notNeeded && deadlinePassed(breach.becameAwareAt, now);
  const countdown = breachClockText(
    {
      becameAwareAt: breach.becameAwareAt,
      icoNotified: !open,
      icoNeeded,
      late: breach.clock.late,
    },
    now,
    zone,
    regulator,
  );

  /** Who recorded that somebody was told and when, where that is not the day given for it. */
  const entered = (
    told: { notifiedAt: string; recordedByMembershipId: string; recordedAt: string },
    deadline: string | null,
  ) => {
    const words = enteredText(
      {
        on: calendarDateIn(told.notifiedAt, zone),
        recordedAt: told.recordedAt,
        deadline: deadline === null ? null : calendarDateIn(deadline, zone),
        by: members?.find(({ id }) => id === told.recordedByMembershipId)?.name ?? 'a team member',
      },
      zone,
    );
    return words === null ? '' : `. ${words}`;
  };
  const icoEntered =
    icoNotification === null ? '' : entered(icoNotification, breach.clock.deadline);
  const enteredLate =
    icoNotification !== null &&
    Date.parse(icoNotification.recordedAt) > Date.parse(breach.clock.deadline);

  // One polite announcement when the deadline passes, and none for each tick of the countdown.
  const wasPassed = useRef(passed);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (passed && !wasPassed.current)
      setAnnouncement(`The 72-hour deadline to tell the ${regulator} has passed.`);
    wasPassed.current = passed;
  }, [passed, regulator]);

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[
          { label: 'Personal data breaches', to: viewPath('breaches') },
          { label: `Breach of ${formatMoment(breach.becameAwareAt, zone)}` },
        ]}
        title="Breach"
        description={`You became aware at ${formatMoment(breach.becameAwareAt, zone)}.`}
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setDialog('assess');
            }}
          >
            Add assessment
          </Button>
        }
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Notice
        tone={passed ? 'danger' : (open && !notNeeded) || enteredLate ? 'warning' : 'success'}
        title={
          notNeeded
            ? 'Nothing to report'
            : open
              ? '72-hour clock'
              : `The ${regulator} has been told`
        }
      >
        <p>
          {notNeeded
            ? `The current assessment says there is no need to tell the ${regulator}. Add an assessment if that changes.`
            : `${countdown}${icoEntered}`}
        </p>
      </Notice>
      <Panel
        title="What happened"
        actions={
          <Button
            onClick={() => {
              setDialog('details');
            }}
          >
            Change details
          </Button>
        }
      >
        <SummaryList
          items={[
            { term: 'Found', value: formatMoment(breach.discoveredAt, zone) },
            {
              term: 'Description',
              value: (
                <LongText as="span" lines={6} label="the description">
                  {breach.description}
                </LongText>
              ),
            },
            {
              term: 'Data involved',
              value: (
                <ul>
                  {breach.dataCategories.map((category) => (
                    <li key={category}>{categoryLabel(category)}</li>
                  ))}
                </ul>
              ),
            },
            { term: 'People affected', value: breach.approximateSubjects ?? 'Not known' },
            { term: 'Records affected', value: breach.approximateRecords ?? 'Not known' },
            {
              term: 'Likely consequences',
              value: (
                <span className="whitespace-pre-wrap">
                  {breach.likelyConsequences || 'None recorded'}
                </span>
              ),
            },
            {
              term: 'What has been done',
              value: (
                <span className="whitespace-pre-wrap">
                  {breach.measuresTaken || 'None recorded'}
                </span>
              ),
            },
          ]}
        />
      </Panel>
      <Panel title="Assessments">
        {assessments.length === 0 ? (
          <p className="text-body text-muted">
            Not assessed yet. Add an assessment to record the risk to people and whom to tell. Each
            one is kept; none is changed or removed.
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {[...assessments].reverse().map((assessment, index) => (
              <li
                key={assessment.id}
                className="flex flex-col gap-0.5 border-b border-divider pb-3 last:border-0 last:pb-0"
              >
                <span className="font-medium">
                  {formatMoment(assessment.assessedAt, zone)}: {riskWords[assessment.riskLevel]}
                  {index === 0 ? ' (current)' : ''}
                </span>
                <span>
                  {assessment.notifyIco
                    ? `Tell the ${regulator}`
                    : `No need to tell the ${regulator}`}
                  .{' '}
                  {assessment.notifySubjects
                    ? 'Tell the people affected'
                    : 'No need to tell the people affected'}
                  .
                </span>
                {assessment.rationale !== '' && (
                  <span className="whitespace-pre-wrap text-muted">{assessment.rationale}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </Panel>
      <Panel
        title="Who has been told"
        actions={
          <>
            {open && (
              <Button
                onClick={() => {
                  setDialog('ico');
                }}
              >
                Record that we told the {regulator}
              </Button>
            )}
            {subjectNotification === null && (
              <Button
                onClick={() => {
                  setDialog('subjects');
                }}
              >
                Record that we told the people affected
              </Button>
            )}
          </>
        }
      >
        <SummaryList
          items={[
            {
              term: `The ${regulator}`,
              value:
                icoNotification === null
                  ? 'Not recorded'
                  : `Told at ${formatMoment(icoNotification.notifiedAt, zone)}, reference ${icoNotification.reference}${
                      icoNotification.lateReason === null
                        ? ''
                        : `. Late: ${lateWords[icoNotification.lateReason].toLowerCase()}`
                    }${icoEntered}`,
            },
            {
              term: 'The people affected',
              value:
                subjectNotification === null
                  ? 'Not recorded'
                  : `Told at ${formatMoment(subjectNotification.notifiedAt, zone)} by ${methodWords[subjectNotification.method].toLowerCase()}${entered(subjectNotification, null)}`,
            },
          ]}
        />
      </Panel>
      <BreachDialog
        open={dialog === 'details'}
        onClose={close}
        breach={breach}
        onSaved={onChange}
      />
      <AssessDialog
        open={dialog === 'assess'}
        onClose={close}
        breachId={breach.id}
        onRecorded={(assessment) => {
          onChange({ ...breach, assessments: [...breach.assessments, assessment] });
        }}
      />
      <IcoDialog open={dialog === 'ico'} onClose={close} breach={breach} onChange={onChange} />
      <SubjectsDialog
        open={dialog === 'subjects'}
        onClose={close}
        breach={breach}
        onChange={onChange}
      />
    </div>
  );
}

export function BreachPage({ breachId }: { breachId: string }) {
  const { state, reload, set } = useRead(loadBreach, breachId);
  return (
    <Reading state={state} label="Loading breach" retry={reload}>
      {(breach) => <BreachDetail breach={breach} onChange={set} />}
    </Reading>
  );
}
