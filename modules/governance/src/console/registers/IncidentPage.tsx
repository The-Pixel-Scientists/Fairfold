// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One incident: what happened, what was done and learned, who was told, and
// the actions still open.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  LongText,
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
  addIncidentTask,
  closeIncident,
  getIncidentHistory,
  listIncidentTasks,
  removeIncidentNotice,
  reopenIncident,
} from '../../contracts/index.ts';
import type { Incident, RegisterChoices } from '../../contracts/index.ts';
import { Gate, None, RemoveDialog, RowButton, useParam } from '../Page.tsx';
import { GOVERNANCE_PATH, INCIDENTS_PATH, riskPath } from '../paths.ts';
import { formatDay } from '../words.ts';
import { IncidentDialog, NoticeDialog } from './IncidentForms.tsx';
import { SeverityTag } from './IncidentsPage.tsx';
import { loadIncident, loadIncidentChoices } from './loaders.ts';

type Told = Incident['notices'][number];

function History({ incidentId }: { incidentId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getIncidentHistory, { params: { incidentId }, query }),
    [incidentId],
  );
  return <RecordHistory load={load} what="this incident" />;
}

const Words = ({ title, label, text }: { title: string; label: string; text: string }) => (
  <div className="flex flex-col gap-1">
    <h3 className="text-body font-semibold text-ink">{title}</h3>
    {text === '' ? (
      <p className="text-body text-muted">Nothing recorded yet.</p>
    ) : (
      <LongText lines={8} label={label}>
        {text}
      </LongText>
    )}
  </div>
);

type Open = 'close' | 'reopen' | 'told' | { change: RegisterChoices } | { remove: Told };

function IncidentView({ initial }: { initial: Incident }) {
  const [incident, setIncident] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [problem, setProblem] = useState('');
  // Counts what was saved, so the history reads again.
  const [saves, setSaves] = useState(0);
  const manage = useCan('governance.incidents.manage');
  const records = useCan('governance.records.read');
  const closed = incident.closedOn !== null;
  const close = () => {
    setOpen(null);
  };
  const saved = (next: Incident) => {
    setIncident(next);
    setSaves((count) => count + 1);
    close();
  };
  const change = () => {
    setProblem('');
    loadIncidentChoices().then(
      (choices) => {
        setOpen({ change: choices });
      },
      () => {
        setProblem('The form did not open. Check your connection and try again.');
      },
    );
  };
  const toldColumns: readonly Column<Told>[] = [
    { key: 'told', header: 'Who was told', rowHeader: true, cell: (row) => row.told },
    { key: 'on', header: 'On', cell: (row) => formatDay(row.toldOn) },
    {
      key: 'reference',
      header: 'Their reference',
      cell: (row) => (row.reference === '' ? <None /> : row.reference),
    },
    ...(manage && !closed
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Told) => (
              <RowButton
                label="Remove"
                target={row.told}
                onClick={() => {
                  setOpen({ remove: row });
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Incidents', to: INCIDENTS_PATH },
          { label: incident.title },
        ]}
        title={incident.title}
        eyebrow={
          <>
            <SeverityTag level={incident.severity} settings={incident.settings} />
            {closed ? <Tag tone="success">Closed</Tag> : <Tag tone="info">Open</Tag>}
          </>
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
              <Button variant="primary" onClick={change}>
                Add to this incident
              </Button>
              <Button
                onClick={() => {
                  setOpen('close');
                }}
              >
                Close incident
              </Button>
            </>
          ))
        }
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      <div className="grid gap-stack xl:grid-cols-[2fr_1fr]">
        <Panel title="What happened">
          <Words title="The details" label="the details" text={incident.description} />
          <Words title="What was done about it" label="what was done" text={incident.done} />
          <Words title="What was learned" label="what was learned" text={incident.lessons} />
        </Panel>
        <Panel title="Who and when">
          <SummaryList
            items={[
              { term: 'Kind', value: incident.kind },
              { term: 'Happened', value: formatDay(incident.happenedOn) },
              { term: 'Reported', value: formatDay(incident.reportedOn) },
              ...(incident.closedOn === null
                ? []
                : [{ term: 'Closed', value: formatDay(incident.closedOn) }]),
              { term: 'Dealing with it', value: incident.owner?.name ?? 'Nobody yet' },
              {
                term: 'Risk it bears on',
                value:
                  incident.risk === null ? (
                    'None'
                  ) : records ? (
                    <Link to={riskPath(incident.risk.id)}>{incident.risk.name}</Link>
                  ) : (
                    incident.risk.name
                  ),
              },
            ]}
          />
        </Panel>
      </div>
      <Panel
        title="Outside bodies told"
        actions={
          manage &&
          !closed && (
            <Button
              onClick={() => {
                setOpen('told');
              }}
            >
              Record who was told
            </Button>
          )
        }
      >
        {incident.notices.length === 0 ? (
          <p className="text-body text-muted">
            Nobody outside has been told, or it has not been recorded.
          </p>
        ) : (
          <DataTable
            caption="Outside bodies told about this incident"
            captionHidden
            columns={toldColumns}
            rows={incident.notices}
            rowKey={(row) => row.id}
          />
        )}
      </Panel>
      <RecordTasksPanel
        routes={{ list: listIncidentTasks, add: addIncidentTask }}
        params={{ incidentId: incident.id }}
        record="this incident"
        title="Actions"
      />
      <History key={saves} incidentId={incident.id} />
      {open === 'close' && (
        <RemoveDialog
          title="Close this incident?"
          description="You can open it again if more comes to light. It has to say what was done first."
          submit="Close incident"
          tone="primary"
          onClose={close}
          action={async () => {
            saved(await call(closeIncident, { params: { incidentId: incident.id } }));
          }}
        />
      )}
      {open === 'reopen' && (
        <RemoveDialog
          title="Open this incident again?"
          description="It goes back among the open incidents, and you can add to it."
          submit="Open incident"
          tone="primary"
          onClose={close}
          action={async () => {
            saved(await call(reopenIncident, { params: { incidentId: incident.id } }));
          }}
        />
      )}
      {open === 'told' && <NoticeDialog incident={incident} onClose={close} onSaved={saved} />}
      {open !== null && typeof open === 'object' && 'remove' in open && (
        <RemoveDialog
          title={`Remove ${open.remove.told}?`}
          description="Remove it only if it was recorded by mistake. The history keeps the change."
          submit="Remove"
          onClose={close}
          action={async () => {
            saved(
              await call(removeIncidentNotice, {
                params: { incidentId: incident.id, noticeId: open.remove.id },
              }),
            );
          }}
        />
      )}
      {open !== null && typeof open === 'object' && 'change' in open && (
        <IncidentDialog
          incident={incident}
          settings={incident.settings}
          today={incident.today}
          choices={open.change}
          onClose={close}
          onSaved={saved}
        />
      )}
    </>
  );
}

function LoadedIncident({ incidentId }: { incidentId: string }) {
  const { state, retry } = useLoad(loadIncident, incidentId);
  return (
    <WhenLoaded state={state} label="Loading the incident" retry={retry}>
      {(incident) => <IncidentView key={incident.id} initial={incident} />}
    </WhenLoaded>
  );
}

export default function IncidentPage() {
  return (
    <Gate permission="governance.incidents.read" title="Incident">
      <LoadedIncident incidentId={useParam('incidentId')} />
    </Gate>
  );
}
