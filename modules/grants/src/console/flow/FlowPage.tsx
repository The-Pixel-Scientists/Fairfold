// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow designer: a round's flow drawn on a canvas, with a panel for
// whatever is chosen. Nothing is saved until the manager saves; leaving with
// changes asks first. A round with no flow moves freely, as before.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Link,
  PageHeader,
  useLeaveGuard,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useMemo, useState } from 'react';

import { setRoundFlow, type Flow, type FlowOptions, type Stage } from '../../contracts/index.ts';
import { ManagePage, useParam } from '../programme/Page.tsx';
import { PROGRAMMES_PATH, programmePath, roundPath, stagesPath } from '../programme/paths.ts';
import { FlowCanvas, type Selection } from './Canvas.tsx';
import { FlowInspector } from './Inspector.tsx';
import { loadFlowPage } from './loaders.ts';
import { newItemId, readables as readablesOf, startingFlow, takenIds } from './model.ts';

interface Problem {
  readonly message: string;
  readonly selection: Selection;
}

/** `body.flow.paths.3.to` is the fourth path; the start and stages likewise. */
function selectionFor(field: string, flow: Flow): Selection {
  const match = /^body\.flow\.(arrival|paths|actions)\.(\d+)/.exec(field);
  if (match === null) return null;
  const index = Number(match[2]);
  if (match[1] === 'arrival') return { kind: 'start' };
  if (match[1] === 'paths') {
    const path = flow.paths[index];
    return path === undefined ? null : { kind: 'path', id: path.id };
  }
  const action = flow.actions[index];
  return action === undefined ? null : { kind: 'stage', id: action.stage };
}

function Designer({
  roundId,
  stages,
  options,
  initial,
  updatedAt = null,
}: {
  roundId: string;
  stages: readonly Stage[];
  options: FlowOptions;
  initial: Flow | null;
  updatedAt?: string | null | undefined;
}) {
  const opened = useOpened({ updatedAt });
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [selection, setSelection] = useState<Selection>(null);
  const [drawing, setDrawing] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [clearing, setClearing] = useState(false);
  const readables = useMemo(() => readablesOf(options), [options]);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  useLeaveGuard(changed);

  // Escape stops drawing a path, wherever focus is.
  useEffect(() => {
    if (drawing === null) return undefined;
    const stop = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawing(null);
    };
    document.addEventListener('keydown', stop);
    return () => {
      document.removeEventListener('keydown', stop);
    };
  }, [drawing]);

  async function save(flow: Flow | null) {
    setPending(true);
    setProblems([]);
    setFailure(null);
    try {
      const result = await opened((given) =>
        call(setRoundFlow, { params: { roundId }, body: { flow } }, given),
      );
      setSaved(result.flow);
      setDraft(result.flow);
      setNote(result.flow === null ? 'The round no longer uses a flow.' : 'Flow saved.');
      if (result.flow === null) setSelection(null);
    } catch (error) {
      if (error instanceof ProblemError && error.errors.length > 0 && flow !== null) {
        setProblems(
          error.errors.map(({ field, message }) => ({
            message,
            selection: selectionFor(field, flow),
          })),
        );
      } else {
        setFailure(error instanceof Error ? error.message : 'The flow could not be saved.');
      }
      setNote('');
    } finally {
      setPending(false);
    }
  }

  function change(next: Flow) {
    setDraft(next);
    setNote('');
  }

  if (draft === null) {
    return (
      <div className="flex flex-col gap-4">
        <EmptyState
          title="This round moves freely"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  setDraft(startingFlow(stages));
                  setNote('');
                }}
              >
                Start from the stages in order
              </Button>
              <Button
                onClick={() => {
                  setDraft({ open: true, arrival: [], paths: [], actions: [], layout: {} });
                  setNote('');
                }}
              >
                Start with free moves
              </Button>
            </div>
          }
        >
          <p>
            Staff can move an application from any stage to any other, and nothing happens on
            arrival. Draw a flow to set where applications start, which stages lead where, which
            moves need sign-off and what happens when one arrives.
          </p>
        </EmptyState>
        {note !== '' && (
          <p role="status" className="text-sm text-muted">
            {note}
          </p>
        )}
      </div>
    );
  }

  const flow = draft;
  const drawingFrom = stages.find((stage) => stage.id === drawing)?.name;

  return (
    <div className="flex flex-col gap-4">
      {(problems.length > 0 || failure !== null) && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border-l-4 border-danger bg-danger-soft p-4"
        >
          <h2 className="font-semibold text-ink">The flow could not be saved</h2>
          {failure !== null && <p className="text-sm text-ink">{failure}</p>}
          <ul className="flex flex-col gap-1 text-sm">
            {problems.map((problem, index) => (
              <li key={index} className="flex flex-wrap items-center gap-2">
                <span className="text-ink">{problem.message}</span>
                {problem.selection !== null && (
                  <Button
                    variant="quiet"
                    className="min-h-0 px-2 py-0.5 text-sm"
                    onClick={() => {
                      setSelection(problem.selection);
                    }}
                  >
                    Show me
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox
          label="Staff may also move applications between stages no path joins"
          checked={flow.open}
          onCheckedChange={(open) => {
            change({ ...flow, open });
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="quiet"
            aria-disabled={Object.keys(flow.layout).length === 0 || undefined}
            onClick={() => {
              if (Object.keys(flow.layout).length > 0) change({ ...flow, layout: {} });
            }}
          >
            Tidy the drawing
          </Button>
        </div>
      </div>
      <p id="flow-canvas-help" className="sr-only">
        Drag a stage to move it, or hold Alt and press the arrow keys.
      </p>
      <p
        role="status"
        className={
          drawing === null
            ? 'sr-only'
            : 'flex flex-wrap items-center gap-2 rounded-md bg-info-soft px-3 py-2 text-sm text-info'
        }
      >
        {drawing !== null && (
          <>
            Drawing a path from {drawingFrom}. Choose the stage it goes to.
            <Button
              variant="quiet"
              className="min-h-0 px-2 py-0.5 text-sm"
              onClick={() => {
                setDrawing(null);
              }}
            >
              Stop drawing
            </Button>
          </>
        )}
      </p>
      {/* The settings sit beside the drawing only when the drawing keeps room
          for three stages (about 48rem); on a laptop they sit below it. */}
      <div className="@container">
        <div className="grid items-start gap-6 @6xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-2">
            <FlowCanvas
              flow={flow}
              stages={stages}
              options={options}
              readables={readables}
              selection={selection}
              onSelect={setSelection}
              onPlace={(stageId, x, y) => {
                change({ ...flow, layout: { ...flow.layout, [stageId]: { x, y } } });
              }}
              drawing={drawing}
              onDraw={setDrawing}
              onDrawTo={(to) => {
                const from = drawing;
                setDrawing(null);
                if (from === null || from === to) return;
                const existing = flow.paths.find((path) => path.from === from && path.to === to);
                if (existing !== undefined) {
                  setSelection({ kind: 'path', id: existing.id });
                  return;
                }
                const id = newItemId('path', takenIds(flow));
                change({
                  ...flow,
                  paths: [
                    ...flow.paths,
                    { id, from, to, label: '', when: [], signOff: 'never', signOffWhen: [] },
                  ],
                });
                setSelection({ kind: 'path', id });
              }}
            />
            <ul aria-label="Key" className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              <li className="flex items-center gap-2">
                <svg aria-hidden="true" width="28" height="6">
                  <line x1="0" y1="3" x2="28" y2="3" stroke="var(--color-edge)" strokeWidth="2" />
                </svg>
                A path staff can take
              </li>
              <li className="flex items-center gap-2">
                <svg aria-hidden="true" width="28" height="6">
                  <line
                    x1="0"
                    y1="3"
                    x2="28"
                    y2="3"
                    stroke="var(--color-edge)"
                    strokeWidth="2"
                    strokeDasharray="6 5"
                  />
                </svg>
                Only when its conditions hold
              </li>
              <li className="flex items-center gap-2">
                <svg aria-hidden="true" width="28" height="6">
                  <line
                    x1="0"
                    y1="3"
                    x2="28"
                    y2="3"
                    stroke="var(--color-warning)"
                    strokeWidth="2"
                  />
                </svg>
                Needs sign-off, marked ✓
              </li>
              <li className="flex items-center gap-2">
                <svg aria-hidden="true" width="28" height="6">
                  <line
                    x1="0"
                    y1="3"
                    x2="28"
                    y2="3"
                    stroke="var(--color-info)"
                    strokeWidth="2"
                    strokeDasharray="6 5"
                  />
                </svg>
                Where sent applications start
              </li>
            </ul>
          </div>
          <aside
            aria-label="Settings for what is chosen"
            className="flex max-h-[80vh] flex-col gap-4 overflow-auto rounded-lg border border-divider bg-surface p-4 shadow-(--shadow-raised) @6xl:sticky @6xl:top-4"
          >
            {selection !== null && (
              <div>
                <Button
                  variant="quiet"
                  className="min-h-0 px-2 py-0.5 text-sm"
                  onClick={() => {
                    setSelection(null);
                  }}
                >
                  <span aria-hidden="true">← </span>Back to the overview
                </Button>
              </div>
            )}
            <FlowInspector
              flow={flow}
              stages={stages}
              options={options}
              readables={readables}
              selection={selection}
              onSelect={setSelection}
              onChange={change}
              onDraw={(from) => {
                setDrawing(from);
              }}
            />
          </aside>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-divider pt-4">
        <Button
          variant="primary"
          aria-disabled={pending || undefined}
          onClick={() => {
            if (!pending) void save(flow);
          }}
        >
          {pending ? 'Saving…' : 'Save flow'}
        </Button>
        {changed && (
          <Button
            onClick={() => {
              setDraft(saved);
              setProblems([]);
              setSelection(null);
            }}
          >
            Undo changes
          </Button>
        )}
        {saved !== null && (
          <Button
            variant="quiet"
            className="text-danger hover:text-danger"
            onClick={() => {
              setClearing(true);
            }}
          >
            Stop using a flow
          </Button>
        )}
        <p role="status" className="text-sm text-muted">
          {changed ? 'You have changes that are not saved.' : note}
        </p>
      </div>
      <Dialog
        open={clearing}
        onOpenChange={setClearing}
        title="Stop using a flow?"
        description="Staff will be able to move applications between any stages, no move will need sign-off and nothing will happen on arrival. Moves already waiting for sign-off stay waiting."
        actions={
          <>
            <Button
              onClick={() => {
                setClearing(false);
              }}
            >
              Keep the flow
            </Button>
            <Button
              variant="danger"
              data-autofocus
              onClick={() => {
                setClearing(false);
                void save(null);
              }}
            >
              Stop using it
            </Button>
          </>
        }
      />
    </div>
  );
}

function FlowScreen({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadFlowPage, roundId);
  const loaded = state.status === 'ready' ? state.value : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          loaded
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: loaded.programme.title, to: programmePath(loaded.programme.id) },
                { label: loaded.round.title, to: roundPath(roundId) },
                { label: 'Flow' },
              ]
            : undefined
        }
        title="Flow"
        description="How applications move through this round: where they start, which stages lead where, which moves need sign-off, and what happens when one arrives."
      />
      <WhenLoaded state={state} label="Loading the flow" retry={retry}>
        {({ stages, flow, options, updatedAt }) =>
          stages.length < 2 ? (
            <EmptyState title="Add stages first">
              <p>
                A flow joins a round’s stages. <Link to={stagesPath(roundId)}>Add stages</Link>,
                then come back to draw how applications move between them.
              </p>
            </EmptyState>
          ) : (
            <Designer
              roundId={roundId}
              stages={stages}
              options={options}
              initial={flow}
              updatedAt={updatedAt}
            />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function FlowPage() {
  return (
    <ManagePage title="Flow">
      <FlowScreen roundId={useParam('roundId')} />
    </ManagePage>
  );
}
