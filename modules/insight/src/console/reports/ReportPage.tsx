// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Dialog,
  ErrorSummary,
  LoadingState,
  Notice,
  PageHeader,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import type { MonitoringReport, ReportDefinition, ReportResult } from '../../contracts/index.ts';
import {
  archiveReport,
  loadReport,
  runEqualityReport,
  runWarehouseReport,
  takeEqualityReport,
} from '../api.ts';
import { saveText } from '../download.ts';
import {
  breakdownLabels,
  formatDate,
  questionWords,
  reportKindLabels,
  tableWords,
} from '../format.ts';
import { MonitoringTable } from '../monitoring/MonitoringTable.tsx';
import { insightPath } from '../paths.ts';
import { LinkButton, Section } from '../parts.tsx';
import { useMonth } from '../tiles/Tile.tsx';
import { FilterWords } from './FilterWords.tsx';
import { WarehouseResult } from './ReportResult.tsx';
import { ReportScheduleSection } from './ReportSchedule.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';
const RUN_BUTTON = 'run-report';

type Outcome =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'failed'; message: string }
  | { status: 'warehouse'; result: ReportResult }
  | { status: 'monitoring'; report: MonitoringReport };

function Details({ report }: { report: ReportDefinition }) {
  return (
    <SummaryList
      items={[
        { term: 'Kind', value: reportKindLabels[report.kind] },
        { term: 'Version', value: report.version },
        { term: 'Last changed', value: formatDate(report.updatedAt) },
        ...(report.kind === 'warehouse'
          ? [
              { term: 'Reads', value: tableWords(report.source) },
              ...(Object.keys(report.filters).length === 0
                ? []
                : [{ term: 'Only rows where', value: <FilterWords report={report} /> }]),
            ]
          : [
              { term: 'Question', value: questionWords(report.source) },
              {
                term: 'Broken down by',
                value:
                  Object.values(report.groupBy)
                    .map((value) => breakdownLabels[value])
                    .join(', ') || 'Nothing',
              },
            ]),
        ...(report.description === null
          ? []
          : [{ term: 'Description', value: report.description }]),
      ]}
    />
  );
}

function done(outcome: Outcome): string {
  if (outcome.status === 'warehouse') {
    const rows = outcome.result.rows.length;
    return `Report run. ${formatNumber(rows)} ${rows === 1 ? 'row' : 'rows'} shown.`;
  }
  if (outcome.status === 'monitoring') {
    return outcome.report.result.status === 'withheld'
      ? 'Report run. The figures are not shown.'
      : 'Report run. The figures are shown.';
  }
  return '';
}

/** Takes an equality monitoring report's figures as a file. Each file is a run of its own. */
function TakeFigures({ reportId }: { reportId: string }) {
  const [taking, setTaking] = useState(false);
  const [said, setSaid] = useState<{ failed: boolean; text: string } | null>(null);

  async function take() {
    setTaking(true);
    setSaid(null);
    try {
      const { filename, csv } = await takeEqualityReport(reportId);
      if (csv === null) {
        setSaid({ failed: true, text: 'The figures are no longer shown, so there is no file.' });
      } else {
        saveText(filename, csv, 'text/csv');
        setSaid({ failed: false, text: `Downloaded ${filename}.` });
      }
    } catch (error) {
      setSaid({ failed: true, text: asProblem(error)?.detail ?? UNEXPECTED });
    } finally {
      setTaking(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        aria-disabled={taking || undefined}
        onClick={() => {
          if (!taking) void take();
        }}
      >
        {taking ? 'Preparing the file' : 'Download CSV'}
      </Button>
      <p
        role="status"
        className={
          said?.failed === true ? 'text-body font-medium text-danger' : 'text-body text-muted'
        }
      >
        {said?.text}
      </p>
    </div>
  );
}

function Content({ initial }: { initial: ReportDefinition }) {
  const [report, setReport] = useState(initial);
  const [outcome, setOutcome] = useState<Outcome>({ status: 'idle' });
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const running = useRef(false);
  const canManage = useCan('insight.reports.manage');
  const canRunMonitoring = useCan('insight.monitoring.report');
  const month = useMonth();
  const archived = report.archivedAt !== null;
  const canRun = !archived && (report.kind === 'warehouse' || canRunMonitoring);

  async function run() {
    if (running.current) return;
    running.current = true;
    setOutcome({ status: 'running' });
    try {
      setOutcome(
        report.kind === 'warehouse'
          ? { status: 'warehouse', result: await runWarehouseReport(report.id) }
          : { status: 'monitoring', report: await runEqualityReport(report.id) },
      );
    } catch (error) {
      setOutcome({ status: 'failed', message: asProblem(error)?.detail ?? UNEXPECTED });
    } finally {
      running.current = false;
    }
  }

  // A warehouse report shows its figures on opening: they are counts of
  // data with nothing personal in it. An equality monitoring report still
  // waits for the button, because each run is a counted, audited look at
  // special category data.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || report.kind !== 'warehouse' || !canRun) return;
    opened.current = true;
    void run();
    // Once, on opening; the button runs it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function archive() {
    try {
      setReport(await archiveReport(report.id));
      setArchiving(false);
      setOutcome({ status: 'idle' });
    } catch (error) {
      setArchiveError(asProblem(error)?.detail ?? UNEXPECTED);
    }
  }

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={report.name}
        breadcrumbs={[{ label: 'Reports', to: insightPath('reports') }, { label: report.name }]}
        eyebrow={archived ? <Tag>Archived</Tag> : undefined}
        actions={
          <>
            {canRun && (
              <Button
                id={RUN_BUTTON}
                variant="primary"
                aria-disabled={outcome.status === 'running' || undefined}
                onClick={() => {
                  void run();
                }}
              >
                Run report
              </Button>
            )}
            {canManage && !archived && (
              <>
                <LinkButton to={insightPath('report-edit', { id: report.id })}>
                  Edit report
                </LinkButton>
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    setArchiveError(null);
                    setArchiving(true);
                  }}
                >
                  Archive report
                </Button>
              </>
            )}
          </>
        }
      />
      <Details report={report} />
      {archived && (
        <Notice tone="neutral" title="This report is archived">
          Make a new report to change or run it.
        </Notice>
      )}
      <div role="status">
        {outcome.status === 'running' && <LoadingState label="Running the report" />}
        {done(outcome) !== '' && <p className="sr-only">{done(outcome)}</p>}
      </div>
      {outcome.status === 'failed' && (
        <ErrorSummary errors={[{ fieldId: RUN_BUTTON, message: outcome.message }]} />
      )}
      {outcome.status === 'warehouse' && (
        <Section title="Figures">
          <WarehouseResult report={report} result={outcome.result} month={month} />
        </Section>
      )}
      {outcome.status === 'monitoring' && (
        <Section title="Figures">
          <MonitoringTable report={outcome.report} title={report.name} />
          {outcome.report.result.status === 'shown' && <TakeFigures reportId={report.id} />}
        </Section>
      )}
      {report.kind === 'warehouse' && !archived && <ReportScheduleSection reportId={report.id} />}
      <Dialog
        open={archiving}
        onOpenChange={setArchiving}
        title="Archive this report?"
        description="An archived report can no longer be changed or run. Its history stays."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setArchiving(false);
              }}
            >
              Keep report
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void archive();
              }}
            >
              Archive report
            </Button>
          </>
        }
      >
        {archiveError !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {archiveError}
          </p>
        )}
      </Dialog>
    </div>
  );
}

export default function ReportPage({ reportId }: { reportId: string }) {
  const { state, retry } = useLoad(loadReport, reportId);
  return (
    <WhenLoaded state={state} label="Loading the report" retry={retry}>
      {(report) => <Content key={report.id} initial={report} />}
    </WhenLoaded>
  );
}
