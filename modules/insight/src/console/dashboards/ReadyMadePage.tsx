// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tool's ready-made dashboard (ADR 0140). Nobody sets it up and nobody can
// change it; a member who sets up reports can take a copy that is theirs.

import type { ModuleId } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Notice,
  PageHeader,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useRequestKey } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { copyReadyMade, loadReadyMade } from '../api.ts';
import { moduleName } from '../format.ts';
import { InsightSections } from '../InsightSections.tsx';
import { insightPath } from '../paths.ts';
import { TileCard, TileFigures, Tiles, widthOf } from '../tiles/Tile.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';

function CopyButton({ tool }: { tool: ModuleId }) {
  const navigate = useNavigate();
  const requestKey = useRequestKey();
  const busy = useRef(false);
  const [copying, setCopying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function copy() {
    if (busy.current) return;
    busy.current = true;
    setCopying(true);
    setProblem(null);
    try {
      const { id } = await copyReadyMade(tool, requestKey({ tool }));
      navigate(insightPath('dashboard', { id }));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
      busy.current = false;
      setCopying(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="primary"
        aria-disabled={copying || undefined}
        onClick={() => {
          void copy();
        }}
      >
        {copying ? 'Making your copy' : 'Make your own copy'}
      </Button>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

export default function ReadyMadePage({ tool }: { tool: ModuleId }) {
  const canManage = useCan('insight.reports.manage');
  const { state, retry } = useLoad(loadReadyMade, tool);
  const name = moduleName(tool);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={name}
        {...(state.status === 'ready' ? { description: state.value.description } : {})}
        breadcrumbs={[{ label: 'Dashboards', to: insightPath('dashboards') }, { label: name }]}
        actions={canManage ? <CopyButton tool={tool} /> : undefined}
      >
        <InsightSections current="dashboards" />
      </PageHeader>
      <WhenLoaded state={state} label={`Working out the figures for ${name}`} retry={retry}>
        {({ tiles }) => (
          <>
            <p className="text-body text-muted">
              {canManage
                ? 'This dashboard comes with Fairfold and its figures are worked out each time it opens. Make your own copy to change what it shows, set targets or share it.'
                : 'This dashboard comes with Fairfold and its figures are worked out each time it opens.'}
            </p>
            <Tiles>
              {tiles.map(({ chart, report, figures }) => (
                <TileCard
                  key={report.name}
                  title={report.name}
                  note={report.description}
                  width={widthOf(chart, report)}
                >
                  {figures === null ? (
                    <Notice tone="neutral" title="These figures are not available here">
                      The records it reads are switched off, or kept back by their data contract.
                    </Notice>
                  ) : (
                    <TileFigures chart={chart} report={report} figures={figures} />
                  )}
                </TileCard>
              ))}
            </Tiles>
          </>
        )}
      </WhenLoaded>
    </div>
  );
}
