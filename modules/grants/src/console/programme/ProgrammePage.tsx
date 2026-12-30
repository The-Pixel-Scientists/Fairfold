// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  CustomFieldsPanel,
  DataTable,
  EmptyState,
  Link,
  LongText,
  PageHeader,
  SummaryList,
  useLoad,
  useSort,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { outcomeIds, outcomes } from '../../contracts/index.ts';
import type { EmailTemplates, Outcome, ProgrammeFile, Round } from '../../contracts/index.ts';
import { useState } from 'react';

import { ConfigHistory } from './ConfigHistory.tsx';
import { formatAwards, formatLocalDay } from './format.ts';
import {
  loadEmails,
  loadProgramme,
  loadProgrammeFields,
  loadProgrammeHistory,
  loadRounds,
  saveProgrammeFields,
} from './loaders.ts';
import { KindTag, LinkButton, ManagePage, Section, StatusTag, useParam } from './Page.tsx';
import { ProgrammeAreaSection } from './ProgrammeArea.tsx';
import { ProgrammeTermsSection } from './ProgrammeTerms.tsx';
import { ProgrammeCaseSection } from './ProgrammeCase.tsx';
import { LinkedDocumentsPanel } from '../documents/LinkedDocumentsPanel.tsx';
import { ProgrammeAtAGlance } from '../finance/ProgrammeFigures.tsx';
import { DownloadSetUp, FileProblem, FullFile } from './ProgrammeFile.tsx';
import {
  editProgrammePath,
  emailsPath,
  newRoundPath,
  PROGRAMMES_PATH,
  roundPath,
} from './paths.ts';
import { ProgrammeSections } from './ProgrammeSections.tsx';

const roundColumns: readonly Column<Round>[] = [
  {
    key: 'round',
    header: 'Round',
    sortable: true,
    rowHeader: true,
    cell: (round) => <Link to={roundPath(round.id)}>{round.title}</Link>,
  },
  { key: 'opens', header: 'Opens', sortable: true, cell: (round) => formatLocalDay(round.opensAt) },
  {
    key: 'closes',
    header: 'Closes',
    sortable: true,
    cell: (round) => formatLocalDay(round.closesAt),
  },
  {
    key: 'budget',
    header: 'Budget',
    align: 'end',
    sortable: true,
    cell: (round) => formatMoney(round.budget),
  },
  {
    key: 'awards',
    header: 'Awards',
    // The range wraps where the table is narrow, instead of running off its edge.
    cell: (round) => (
      <span className="block whitespace-normal">
        {formatAwards(round.awardMinimum, round.awardMaximum)}
      </span>
    ),
  },
];

const sortKeys = {
  round: (round: Round) => round.title,
  opens: (round: Round) => round.opensAt,
  closes: (round: Round) => round.closesAt,
  budget: (round: Round) => round.budget.amountMinor,
};

function RoundTable({ rounds, programmeId }: { rounds: readonly Round[]; programmeId: string }) {
  const { sort, setSort, sorted } = useSort(rounds, sortKeys, {
    key: 'opens',
    direction: 'descending',
  });
  return (
    <DataTable
      caption="Rounds, one row for each round"
      captionHidden
      columns={roundColumns}
      rows={sorted}
      rowKey={(round) => round.id}
      {...(sort && { sort })}
      onSortChange={setSort}
      empty={
        <EmptyState
          title="No rounds yet"
          headingLevel="h3"
          action={
            <LinkButton to={newRoundPath(programmeId)} variant="primary">
              Add a round
            </LinkButton>
          }
        >
          <p>
            A round has opening and closing dates, a budget and an award range, and starts with the
            stages Intake, Review and Decision.
          </p>
        </EmptyState>
      }
    />
  );
}

function Rounds({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadRounds, programmeId);
  return (
    <Section title="Rounds">
      <WhenLoaded state={state} label="Loading rounds" retry={retry}>
        {({ rounds }) => <RoundTable rounds={rounds} programmeId={programmeId} />}
      </WhenLoaded>
    </Section>
  );
}

interface EmailRow {
  outcome: Outcome;
  subject: string;
  version: number;
}

const emailColumns: readonly Column<EmailRow>[] = [
  { key: 'email', header: 'Email', rowHeader: true, cell: (row) => outcomes[row.outcome] },
  { key: 'subject', header: 'Subject', cell: (row) => row.subject },
  { key: 'version', header: 'Version', align: 'end', cell: (row) => row.version },
];

const emailRows = (templates: EmailTemplates): EmailRow[] =>
  outcomeIds.map((outcome) => ({ outcome, ...templates[outcome] }));

/** The three outcome emails as they stand, with the way to change them. */
function OutcomeEmails({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadEmails, programmeId);
  return (
    <Section
      title="Outcome emails"
      action={<LinkButton to={emailsPath(programmeId)}>Edit emails</LinkButton>}
    >
      <WhenLoaded state={state} label="Loading emails" retry={retry}>
        {(templates) => (
          <DataTable
            caption="Outcome emails, one row for each email"
            captionHidden
            columns={emailColumns}
            rows={emailRows(templates)}
            rowKey={(row) => row.outcome}
          />
        )}
      </WhenLoaded>
    </Section>
  );
}

function Programme({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadProgramme, programmeId);
  const programme = state.status === 'ready' ? state.value : null;
  const [problem, setProblem] = useState<string[]>([]);
  const [saved, setSaved] = useState<ProgrammeFile | null>(null);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Programmes', to: PROGRAMMES_PATH },
          { label: programme?.title ?? 'Programme' },
        ]}
        eyebrow={
          programme && (
            <span className="flex flex-wrap gap-2">
              <StatusTag status={programme.status} />
              <KindTag kind={programme.kind} />
            </span>
          )
        }
        title={programme?.title ?? 'Programme'}
        description={programme?.summary}
        actions={
          <>
            {programme !== null && (
              <DownloadSetUp
                programmeId={programmeId}
                title={programme.title}
                onSaved={setSaved}
                onProblem={setProblem}
              />
            )}
            <LinkButton to={editProgrammePath(programmeId)}>Edit programme</LinkButton>
            <LinkButton to={newRoundPath(programmeId)} variant="primary">
              New round
            </LinkButton>
          </>
        }
      >
        <FileProblem title="We could not download the set-up" messages={problem} />
        <FullFile file={saved} />
        <ProgrammeSections programmeId={programmeId} />
      </PageHeader>
      <ProgrammeAtAGlance programmeId={programmeId} />
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-8">
          <Rounds programmeId={programmeId} />
          <WhenLoaded state={state} label="Loading the programme" retry={retry}>
            {({ description }) => (
              <Section title="About this programme">
                <SummaryList
                  items={[
                    {
                      term: 'Description',
                      value:
                        description === '' ? (
                          <span className="text-muted">No description yet.</span>
                        ) : (
                          <LongText as="span" lines={6} label="the description">
                            {description}
                          </LongText>
                        ),
                    },
                  ]}
                />
              </Section>
            )}
          </WhenLoaded>
          <ProgrammeAreaSection programmeId={programmeId} />
          <ProgrammeTermsSection programmeId={programmeId} />
          <ProgrammeCaseSection programmeId={programmeId} />
          <LinkedDocumentsPanel recordKey={`programme:${programmeId}`} />
          <CustomFieldsPanel
            id={programmeId}
            load={loadProgrammeFields}
            save={saveProgrammeFields}
            canEdit
          />
          <OutcomeEmails programmeId={programmeId} />
        </div>
        <ConfigHistory load={loadProgrammeHistory} id={programmeId} />
      </div>
    </>
  );
}

/** One programme: how it is going, its rounds, what it is for and its emails, and who changed its set-up and when. */
export default function ProgrammePage() {
  return (
    <ManagePage title="Programme">
      <Programme programmeId={useParam('programmeId')} />
    </ManagePage>
  );
}
