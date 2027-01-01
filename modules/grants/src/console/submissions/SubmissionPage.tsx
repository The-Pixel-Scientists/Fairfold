// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  CustomFieldsPanel,
  PageHeader,
  RecordTasksPanel,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useLocation,
  useRecordTitle,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  applicationTaskRoutes,
  asksEligibility,
  submissionQuerySchema,
} from '../../contracts/index.ts';
import type { Stage, Submission, SubmissionQuery } from '../../contracts/index.ts';
import { AssignmentsPanel } from '../assessment/AssignmentsPanel.tsx';
import { useSubmissionExtensions } from '../extensions.tsx';
import { FlowPanel } from '../flow/FlowPanel.tsx';
import { DecisionPanel } from '../decisions/DecisionPanel.tsx';
import { FinanceTab } from '../finance/FinanceTab.tsx';
import { ReportsTab } from '../reports/ReportsTab.tsx';
import { formatMoment } from '../programme/format.ts';
import { useParam } from '../programme/Page.tsx';
import { ReminderHistory, loadSubmissionReminders } from '../reminders/ReminderHistory.tsx';
import { AdjustmentsPanel } from './adjustments/AdjustmentsPanel.tsx';
import { Aside } from './detail/Aside.tsx';
import { SnapshotPanel } from './detail/SnapshotPanel.tsx';
import { ApplicationTab } from './detail/ApplicationTab.tsx';
import { EligibilityTab } from './detail/EligibilityTab.tsx';
import { HistoryTab } from './detail/HistoryTab.tsx';
import { Neighbours } from './detail/Neighbours.tsx';
import { StagePath } from './detail/StagePath.tsx';
import { loadSubmission, loadSubmissionFields, saveSubmissionFields } from './loaders.ts';
import { ConversationsPanel } from './messages/ConversationsPanel.tsx';
import { NotesPanel } from './notes/NotesPanel.tsx';
import { PartnersPanel } from '../partners/PartnersPanel.tsx';
import { EntryLinksPanel } from './EntryLinksPanel.tsx';
import { ReferencesTab } from '../references/ReferencesTab.tsx';
import { RisksPanel } from '../risks/RisksPanel.tsx';
import { submissionsPath } from './paths.ts';
import { searchOf } from './query.ts';
import { ReadPage } from './ReadPage.tsx';
import { RevisionsPanel } from './revisions/RevisionsPanel.tsx';
import { ColleaguesPanel } from '../colleagues/ColleaguesPanel.tsx';
import { EligibilityTag, StatusTag } from './words.tsx';

const NO_QUERY: SubmissionQuery = {};

/** The tabs a link can open by name, as `#finance` on the address. */
const TABS = [
  'application',
  'eligibility',
  'partners',
  'references',
  'finance',
  'reports',
  'risks',
  'notes',
  'messages',
  'history',
];

function About({ submission }: { submission: Submission }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Tag tone="info">{submission.stage.name}</Tag>
      <StatusTag status={submission.status} decision={submission.decision} />
      {submission.late && <Tag tone="warning">Late</Tag>}
      {submission.withApplicant === true && (
        <Tag tone="warning">With the applicant for changes</Tag>
      )}
      {submission.submissionRoute === 'assisted' && (
        <Tag tone="info">
          Submitted by staff{submission.submittedBy?.name ? `: ${submission.submittedBy.name}` : ''}
        </Tag>
      )}
      <EligibilityTag
        outcome={submission.eligibility}
        asked={asksEligibility(submission.form.definition)}
      />
      <span>
        {submission.programme.title}, {submission.round.title}
      </span>
      {submission.withdrawnAt !== null && (
        <span>Withdrawn on {formatMoment(submission.withdrawnAt)}</span>
      )}
    </span>
  );
}

/**
 * Where the submission stands in its round, for choosing the page's one main
 * button: a stage that holds reviews wants reviewers first, the last stage
 * wants a decision, and otherwise the way forward leads. Without the round's
 * stages none of this is known, and no button is the main one.
 */
function standing(stages: readonly Stage[] | null | undefined, stageId: string) {
  const ordered = [...(stages ?? [])].sort((a, b) => a.position - b.position);
  const at = ordered.findIndex(({ id }) => id === stageId);
  const stage = ordered[at];
  return {
    onward: at === -1 ? [] : ordered.slice(at + 1).map(({ id }) => id),
    reviewStage:
      stage !== undefined && (stage.criteria.length > 0 || (stage.questions ?? []).length > 0),
    lastStage: stage !== undefined && ordered.at(-1)?.id === stageId,
  };
}

function Detail({ submissionId }: { submissionId: string }) {
  const search = useSearch(submissionQuerySchema);
  const query = search.success ? search.data : NO_QUERY;
  const { state, retry, refresh } = useLoad(loadSubmission, submissionId);
  const loaded = state.status === 'ready' ? state.value : null;
  const extensions = useSubmissionExtensions();
  const name = loaded?.submission.organisation.name ?? 'Submission';
  useRecordTitle(loaded?.submission.organisation.name);
  const mayTriage = useCan('grants.applications.triage');
  const asked = useLocation().hash.slice(1);
  // Told by the reviewers card when assigning reviewers is the thing to do next.
  const [reviewersWanted, setReviewersWanted] = useState(false);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Submissions', to: submissionsPath(searchOf(query)) },
          { label: name },
        ]}
        title={name}
        description={loaded && <About submission={loaded.submission} />}
        actions={<Neighbours query={query} id={submissionId} />}
      >
        {loaded?.stages && (
          <StagePath
            stages={loaded.stages}
            submission={loaded.submission}
            reviewersWanted={reviewersWanted}
          />
        )}
      </PageHeader>
      <WhenLoaded state={state} label="Loading the submission" retry={retry}>
        {({ submission, files, stages }) => {
          const { onward, reviewStage, lastStage } = standing(stages, submission.stage.id);
          return (
            <Tabs
              label="Submission sections"
              {...(TABS.includes(asked) && { defaultTab: asked })}
              aside={
                // On a wide screen the cards stay in view beside a long application, what to
                // do next first, and scroll on their own when they are taller than the screen.
                <div className="flex flex-col gap-5 xl:sticky xl:top-4 xl:-m-1 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto xl:p-1">
                  {submission.status === 'submitted' && (
                    <FlowPanel
                      // What holds it up is read again in a new stage, and with its applicant.
                      key={`${submission.stage.id}:${String(submission.withApplicant === true)}`}
                      submissionId={submission.id}
                      onMoved={retry}
                      onward={onward}
                      follows={reviewersWanted}
                      // Only where the stages are known, or every move would look like a way back.
                      settled={submission.decision?.released === true && (stages ?? []).length > 0}
                    />
                  )}
                  <AssignmentsPanel
                    submission={submission}
                    reviewStage={reviewStage}
                    onWanted={setReviewersWanted}
                  />
                  <DecisionPanel
                    submission={submission}
                    lastStage={lastStage && !reviewersWanted}
                  />
                  <EntryLinksPanel submissionId={submission.id} />
                  <RecordTasksPanel
                    routes={applicationTaskRoutes}
                    params={{ submissionId: submission.id }}
                    record="this application"
                  />
                  {extensions.map(({ key, Panels }) => (
                    <Panels
                      key={key}
                      submissionId={submission.id}
                      organisation={
                        submission.applicantKind === 'individual' ? null : submission.organisation
                      }
                    />
                  ))}
                  <RevisionsPanel submission={submission} onChanged={refresh} />
                  <ColleaguesPanel submissionId={submission.id} />
                  <AdjustmentsPanel submission={submission} />
                  <SubmissionFields submissionId={submission.id} />
                  <ReminderHistory load={loadSubmissionReminders} id={submission.id} />
                  {submission.organisationSnapshot !== undefined && (
                    <SnapshotPanel
                      snapshot={submission.organisationSnapshot}
                      {...(submission.currentOrganisation && {
                        current: submission.currentOrganisation,
                        ...(submission.currentOrganisation.href !== null && {
                          currentHref: submission.currentOrganisation.href,
                        }),
                      })}
                    />
                  )}
                  <Aside submission={submission} />
                </div>
              }
              tabs={[
                {
                  id: 'application',
                  label: 'Application',
                  content: <ApplicationTab submission={submission} files={files} />,
                },
                {
                  id: 'eligibility',
                  label: 'Eligibility',
                  content: <EligibilityTab submission={submission} />,
                },
                {
                  id: 'partners',
                  label: 'Partners',
                  content: <PartnersPanel submissionId={submission.id} />,
                },
                ...(mayTriage
                  ? [
                      {
                        id: 'references',
                        label: 'References',
                        content: <ReferencesTab submissionId={submission.id} />,
                      },
                    ]
                  : []),
                {
                  id: 'finance',
                  label: 'Budget, countries and payments',
                  content: <FinanceTab submissionId={submission.id} />,
                },
                {
                  id: 'reports',
                  label: 'Progress reports',
                  content: <ReportsTab submissionId={submission.id} />,
                },
                {
                  id: 'risks',
                  label: 'Risks',
                  content: <RisksPanel submissionId={submission.id} />,
                },
                {
                  id: 'notes',
                  label: 'Notes',
                  content: <NotesPanel submissionId={submission.id} />,
                },
                {
                  id: 'messages',
                  label: 'Conversations',
                  content: <ConversationsPanel submissionId={submission.id} />,
                },
                {
                  id: 'history',
                  label: 'History',
                  content: (
                    <HistoryTab
                      history={submission.history}
                      assisted={submission.submissionRoute === 'assisted'}
                    />
                  ),
                },
              ]}
            />
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** The funder's own fields on this submission, changed by those who triage. */
function SubmissionFields({ submissionId }: { submissionId: string }) {
  const canEdit = useCan('grants.applications.triage');
  return (
    <CustomFieldsPanel
      id={submissionId}
      load={loadSubmissionFields}
      save={saveSubmissionFields}
      canEdit={canEdit}
    />
  );
}

/** One submission: its answers, eligibility and history, the organisation and contact, and a way to the next one in the list. */
export default function SubmissionPage() {
  const submissionId = useParam('submissionId');
  return (
    <ReadPage title="Submission" what="submissions">
      <Detail key={submissionId} submissionId={submissionId} />
    </ReadPage>
  );
}
