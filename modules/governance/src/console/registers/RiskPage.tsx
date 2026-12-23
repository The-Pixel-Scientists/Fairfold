// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One risk: what it is, how it has been judged over time, what is in place
// and the actions still open.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import {
  addRiskTask,
  getRiskHistory,
  listRiskTasks,
  reopenRisk,
  riskResponseLabels,
} from '../../contracts/index.ts';
import type { RegisterChoices, Risk } from '../../contracts/index.ts';
import { Gate, RemoveDialog, useParam } from '../Page.tsx';
import { GOVERNANCE_PATH, RISKS_PATH } from '../paths.ts';
import { formatDay } from '../words.ts';
import { loadRisk, loadRiskChoices } from './loaders.ts';
import { BandTag, plural } from './parts.tsx';
import { CloseRiskDialog, ReviewDialog, RiskDialog } from './RiskForms.tsx';

type Rating = Risk['ratings'][number];

const ratingColumns = (risk: Risk): readonly Column<Rating>[] => [
  { key: 'on', header: 'Judged on', rowHeader: true, cell: (row) => formatDay(row.on) },
  {
    key: 'score',
    header: 'Score',
    cell: (row) => <BandTag band={row.band} score={row.score} />,
  },
  {
    key: 'levels',
    header: 'Likelihood and impact',
    cell: (row) => (
      <>
        {risk.settings.likelihoodWords[row.likelihood - 1]},{' '}
        {risk.settings.impactWords[row.impact - 1]}
      </>
    ),
  },
  {
    key: 'note',
    header: 'What changed',
    cell: (row) => (
      <span className="block min-w-48 max-w-96 whitespace-pre-line">
        {row.note === '' ? <span className="text-muted">Nothing noted</span> : row.note}
      </span>
    ),
  },
  { key: 'by', header: 'By', cell: (row) => row.by ?? 'Name not on record' },
];

function History({ riskId }: { riskId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getRiskHistory, { params: { riskId }, query }),
    [riskId],
  );
  return <RecordHistory load={load} what="this risk" />;
}

function RiskView({ initial }: { initial: Risk }) {
  const [risk, setRisk] = useState(initial);
  const [open, setOpen] = useState<
    'review' | 'close' | 'reopen' | { choices: RegisterChoices } | null
  >(null);
  const [problem, setProblem] = useState('');
  const manage = useCan('governance.risks.manage');
  const closed = risk.closedOn !== null;
  const close = () => {
    setOpen(null);
  };
  const saved = (next: Risk) => {
    setRisk(next);
    close();
  };
  const change = () => {
    setProblem('');
    loadRiskChoices().then(
      (choices) => {
        setOpen({ choices });
      },
      () => {
        setProblem('The form did not open. Check your connection and try again.');
      },
    );
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Risks', to: RISKS_PATH },
          { label: risk.title },
        ]}
        title={risk.title}
        eyebrow={
          closed ? (
            <Tag tone="neutral">Closed</Tag>
          ) : (
            <BandTag band={risk.band} score={risk.score} />
          )
        }
        actions={
          manage &&
          (closed ? (
            <Button
              onClick={() => {
                setOpen('reopen');
              }}
            >
              Open it again
            </Button>
          ) : (
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen('review');
                }}
              >
                Review this risk
              </Button>
              <Button onClick={change}>Change details</Button>
              <Button
                onClick={() => {
                  setOpen('close');
                }}
              >
                Close risk
              </Button>
            </>
          ))
        }
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      {closed && (
        <Notice tone="info" title={`Closed on ${formatDay(risk.closedOn ?? '')}`}>
          {risk.closedReason}
        </Notice>
      )}
      {risk.overdue && (
        <Notice tone="warning" title="Its review is overdue">
          It was due on {formatDay(risk.nextReviewOn ?? '')}.
        </Notice>
      )}
      <div className="grid gap-stack xl:grid-cols-[2fr_1fr]">
        <Panel title="About this risk">
          {risk.description !== '' && (
            <LongText label="the description">{risk.description}</LongText>
          )}
          <SummaryList
            items={[
              { term: 'What we will do', value: riskResponseLabels[risk.response] },
              {
                term: 'In place already',
                value:
                  risk.controls === '' ? (
                    'Nothing written down'
                  ) : (
                    <span className="whitespace-pre-line">{risk.controls}</span>
                  ),
              },
              {
                term: 'Aim',
                value:
                  risk.targetScore === null
                    ? 'None set'
                    : `Score ${String(risk.targetScore)} or lower${risk.score > risk.targetScore ? `, ${String(risk.score - risk.targetScore)} below where it is now` : ', met'}`,
              },
            ]}
          />
        </Panel>
        <Panel title="Who and when">
          <SummaryList
            items={[
              { term: 'Owner', value: risk.owner?.name ?? 'Nobody yet' },
              { term: 'Watched by', value: risk.board?.name ?? 'No group' },
              { term: 'Category', value: risk.category },
              { term: 'Identified', value: formatDay(risk.identifiedOn) },
              {
                term: 'Next review',
                value: risk.nextReviewOn === null ? 'None set' : formatDay(risk.nextReviewOn),
              },
            ]}
          />
        </Panel>
      </div>
      <Panel title="How it has been judged">
        <p className="text-body text-muted">{plural(risk.ratings.length, 'time')} so far.</p>
        <DataTable
          caption="Each time this risk was judged, latest first"
          captionHidden
          columns={ratingColumns(risk)}
          rows={risk.ratings}
          rowKey={(row) => row.id}
        />
      </Panel>
      <RecordTasksPanel
        routes={{ list: listRiskTasks, add: addRiskTask }}
        params={{ riskId: risk.id }}
        record="this risk"
        title="Actions"
      />
      <History key={`${risk.id}-${String(risk.ratings.length)}`} riskId={risk.id} />
      {open === 'review' && <ReviewDialog risk={risk} onClose={close} onSaved={saved} />}
      {open === 'close' && <CloseRiskDialog risk={risk} onClose={close} onSaved={saved} />}
      {open === 'reopen' && (
        <RemoveDialog
          title="Open this risk again?"
          description="It goes back on the register as it was last judged."
          submit="Open risk"
          tone="primary"
          onClose={close}
          action={async () => {
            saved(await call(reopenRisk, { params: { riskId: risk.id } }));
          }}
        />
      )}
      {open !== null && typeof open === 'object' && (
        <RiskDialog
          risk={risk}
          settings={risk.settings}
          today={risk.today}
          choices={open.choices}
          onClose={close}
          onSaved={saved}
        />
      )}
    </>
  );
}

function LoadedRisk({ riskId }: { riskId: string }) {
  const { state, retry } = useLoad(loadRisk, riskId);
  return (
    <WhenLoaded state={state} label="Loading the risk" retry={retry}>
      {(risk) => <RiskView key={risk.id} initial={risk} />}
    </WhenLoaded>
  );
}

export default function RiskPage() {
  return (
    <Gate permission="governance.records.read" title="Risk">
      <LoadedRisk riskId={useParam('riskId')} />
    </Gate>
  );
}
