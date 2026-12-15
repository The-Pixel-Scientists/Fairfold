// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow drawn: where an application starts, a card for each stage, and an
// arrow for each path, coloured by whether it needs sign-off and dashed when
// it holds only under conditions. Cards drag to where the manager wants them
// (Alt and the arrow keys do the same), and the + on a card draws a new path
// from it: choose the stage it goes to. Everything drawn here can also be
// changed from the panel beside it, so the canvas is never the only way.

import { cx } from '@pixel-scientists/ui';
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import type { Flow, FlowOptions, FlowPath, Stage } from '../../contracts/index.ts';
import {
  actionWords,
  canvasSize,
  CARD,
  conditionsWords,
  placeOf,
  START,
  type Readable,
} from './model.ts';

export type Selection =
  | { readonly kind: 'start' }
  | { readonly kind: 'stage'; readonly id: string }
  | { readonly kind: 'path'; readonly id: string }
  | null;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Box extends Point {
  readonly width: number;
  readonly height: number;
}

/** A curve from one box to another, leaving and arriving by the sides that face each other. */
function curve(from: Box, to: Box) {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  let p0: Point;
  let p1: Point;
  let p2: Point;
  let p3: Point;
  if (dx > (from.width + to.width) / 2 - 24) {
    // Low on the cards, so the label in the gap sits under their words.
    p0 = { x: from.x + from.width, y: from.y + from.height - 22 };
    p3 = { x: to.x, y: to.y + to.height - 22 };
    const bend = Math.max(36, (p3.x - p0.x) / 2);
    p1 = { x: p0.x + bend, y: p0.y };
    p2 = { x: p3.x - bend, y: p3.y };
  } else if (dx < -(from.width + to.width) / 2 + 24) {
    // Backwards: under the cards, so it never hides a forward arrow.
    p0 = { x: fc.x - 24, y: from.y + from.height };
    p3 = { x: tc.x + 24, y: to.y + to.height };
    const low = Math.max(p0.y, p3.y) + 72;
    p1 = { x: p0.x, y: low };
    p2 = { x: p3.x, y: low };
  } else if (dy >= 0) {
    p0 = { x: fc.x, y: from.y + from.height };
    p3 = { x: tc.x, y: to.y };
    const bend = Math.max(28, (p3.y - p0.y) / 2);
    p1 = { x: p0.x, y: p0.y + bend };
    p2 = { x: p3.x, y: p3.y - bend };
  } else {
    p0 = { x: fc.x, y: from.y };
    p3 = { x: tc.x, y: to.y + to.height };
    const bend = Math.max(28, (p0.y - p3.y) / 2);
    p1 = { x: p0.x, y: p0.y - bend };
    p2 = { x: p3.x, y: p3.y + bend };
  }
  const d = `M ${String(p0.x)} ${String(p0.y)} C ${String(p1.x)} ${String(p1.y)}, ${String(p2.x)} ${String(p2.y)}, ${String(p3.x)} ${String(p3.y)}`;
  const mid = {
    x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8,
    y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8,
  };
  return { d, mid };
}

/** From the start to a stage: out to the right and down into the card's top, or straight down. */
function startCurve(to: Box) {
  const top = { x: to.x + to.width / 2, y: to.y };
  const right = START.x + START.width;
  if (top.x > right + 16) {
    const p0 = { x: right, y: START.y + START.height / 2 };
    const d = `M ${String(p0.x)} ${String(p0.y)} C ${String(top.x)} ${String(p0.y)}, ${String(top.x)} ${String(p0.y)}, ${String(top.x)} ${String(top.y)}`;
    return { d, mid: { x: (p0.x + top.x) / 2 + (top.x - p0.x) / 4, y: p0.y + (top.y - p0.y) / 4 } };
  }
  const p0 = { x: START.x + START.width / 2, y: START.y + START.height };
  const bend = Math.max(24, (top.y - p0.y) / 2);
  const d = `M ${String(p0.x)} ${String(p0.y)} C ${String(p0.x)} ${String(p0.y + bend)}, ${String(top.x)} ${String(top.y - bend)}, ${String(top.x)} ${String(top.y)}`;
  return { d, mid: { x: (p0.x + top.x) / 2, y: (p0.y + top.y) / 2 } };
}

const tone = (path: FlowPath) => (path.signOff === 'never' ? 'plain' : 'signoff');
const strokes = {
  plain: 'var(--color-edge)',
  signoff: 'var(--color-warning)',
  start: 'var(--color-info)',
  chosen: 'var(--color-focus)',
} as const;

export interface CanvasProps {
  readonly flow: Flow;
  readonly stages: readonly Stage[];
  readonly options: FlowOptions;
  readonly readables: readonly Readable[];
  readonly selection: Selection;
  readonly onSelect: (selection: Selection) => void;
  /** Moves a stage's card. */
  readonly onPlace: (stageId: string, x: number, y: number) => void;
  /** The stage a new path is being drawn from, or null. */
  readonly drawing: string | null;
  readonly onDraw: (from: string | null) => void;
  /** Draws the path from `drawing` to this stage. */
  readonly onDrawTo: (to: string) => void;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const snap = (value: number) => Math.round(value / 8) * 8;

function StageCard({
  stage,
  place,
  flow,
  options,
  chosen,
  drawing,
  first,
  onSelect,
  onPlace,
  onDraw,
  onDrawTo,
}: {
  stage: Stage;
  place: Point;
  flow: Flow;
  options: FlowOptions;
  chosen: boolean;
  drawing: string | null;
  first: boolean;
  onSelect: () => void;
  onPlace: (x: number, y: number) => void;
  onDraw: () => void;
  onDrawTo: () => void;
}) {
  const [dragAt, setDragAt] = useState<Point | null>(null);
  const grab = useRef<{ pointer: Point; from: Point; moved: boolean } | null>(null);
  const actions = flow.actions.filter((action) => action.stage === stage.id);
  const at = dragAt ?? place;
  const target = drawing !== null && drawing !== stage.id;
  const source = drawing === stage.id;

  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drawing !== null) return;
    grab.current = { pointer: { x: event.clientX, y: event.clientY }, from: place, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const held = grab.current;
    if (held === null) return;
    const dx = event.clientX - held.pointer.x;
    const dy = event.clientY - held.pointer.y;
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    held.moved = true;
    setDragAt({
      x: clamp(snap(held.from.x + dx), 8, 3800),
      y: clamp(snap(held.from.y + dy), 16, 3800),
    });
  }

  function up() {
    const held = grab.current;
    if (held?.moved === true && dragAt !== null) onPlace(dragAt.x, dragAt.y);
    setDragAt(null);
  }

  function click() {
    if (grab.current?.moved === true) {
      grab.current = null;
      return;
    }
    grab.current = null;
    if (target) onDrawTo();
    else onSelect();
  }

  function keys(event: KeyboardEvent<HTMLButtonElement>) {
    if (!event.altKey) return;
    const step = event.shiftKey ? 64 : 16;
    const by: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const shift = by[event.key];
    if (shift === undefined) return;
    event.preventDefault();
    onPlace(clamp(place.x + shift.x, 8, 3800), clamp(place.y + shift.y, 16, 3800));
  }

  return (
    <div
      className="absolute"
      style={{ left: at.x, top: at.y, width: CARD.width, height: CARD.height }}
    >
      <button
        type="button"
        aria-pressed={chosen}
        aria-describedby="flow-canvas-help"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={click}
        onKeyDown={keys}
        className={cx(
          'flex h-full w-full touch-none flex-col items-start gap-1 overflow-hidden rounded-lg border bg-surface px-3 py-2 text-left',
          'shadow-(--shadow-raised) transition-[box-shadow,border-color] duration-(--motion-fast)',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          dragAt === null ? 'cursor-grab' : 'cursor-grabbing shadow-(--shadow-overlay)',
          chosen ? 'border-focus ring-2 ring-focus/30' : 'border-divider hover:border-edge',
          target && 'cursor-crosshair border-dashed border-info bg-info-soft',
          source && 'border-info',
        )}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className="truncate font-medium text-ink">{stage.name}</span>
          {first && (
            <span className="shrink-0 rounded-full bg-sunken px-2 text-xs text-muted">First</span>
          )}
        </span>
        {actions.length === 0 ? (
          <span className="text-xs text-muted">
            {target ? `Send applications here` : 'Nothing happens on arrival'}
          </span>
        ) : (
          <span className="flex w-full flex-col gap-0.5">
            {actions.slice(0, 2).map((action) => (
              <span key={action.id} className="truncate text-xs text-muted">
                <span aria-hidden="true">↳ </span>
                {actionWords(action, options)}
              </span>
            ))}
            {actions.length > 2 && (
              <span className="text-xs text-muted">and {actions.length - 2} more</span>
            )}
          </span>
        )}
        <span className="sr-only">
          {target ? `. Draw the path to ${stage.name}` : `. Show what happens in ${stage.name}`}
        </span>
      </button>
      {drawing === null && (
        <button
          type="button"
          onClick={onDraw}
          title={`Draw a path from ${stage.name}`}
          className={cx(
            'absolute top-3 -right-3 flex size-6 items-center justify-center rounded-full',
            'border border-edge bg-surface text-sm leading-none text-ink shadow-(--shadow-raised)',
            'hover:border-ink hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          )}
        >
          <span aria-hidden="true">+</span>
          <span className="sr-only">Draw a path from {stage.name}</span>
        </button>
      )}
    </div>
  );
}

/** A label on an arrow: a button that opens what it stands for. */
function Chip({
  at,
  chosen,
  tone: kind,
  onClick,
  children,
  name,
}: {
  at: Point;
  chosen: boolean;
  tone: 'plain' | 'signoff' | 'start';
  onClick: () => void;
  children: ReactNode;
  name: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={chosen}
      aria-label={name}
      title={name}
      style={{ left: at.x, top: at.y }}
      className={cx(
        'absolute flex max-w-32 -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border px-2 py-0.5',
        'text-xs whitespace-nowrap shadow-(--shadow-raised)',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        kind === 'signoff' && 'border-warning bg-warning-soft text-warning',
        kind === 'start' && 'border-info bg-info-soft text-info',
        kind === 'plain' && 'border-divider bg-surface text-muted hover:text-ink',
        chosen && 'ring-2 ring-focus',
      )}
    >
      {children}
    </button>
  );
}

export function FlowCanvas({
  flow,
  stages,
  options,
  readables,
  selection,
  onSelect,
  onPlace,
  drawing,
  onDraw,
  onDrawTo,
}: CanvasProps) {
  const size = canvasSize(flow, stages);
  const box = (id: string): Box | undefined =>
    stages.some((stage) => stage.id === id) ? { ...placeOf(flow, stages, id), ...CARD } : undefined;
  const firstId = stages[0]?.id;
  const chosenPath = selection?.kind === 'path' ? selection.id : null;
  const startChosen = selection?.kind === 'start';

  const arrows: {
    key: string;
    d: string;
    stroke: string;
    dashed: boolean;
    chip: ReactNode;
  }[] = [];

  // From the start: each arrival rule, then where the rest go.
  const arrivalTargets = new Map<string, number>();
  flow.arrival.forEach((rule, index) => {
    const to = box(rule.to);
    if (to === undefined) return;
    const { d, mid } = startCurve(to);
    const seen = arrivalTargets.get(rule.to) ?? 0;
    arrivalTargets.set(rule.to, seen + 1);
    arrows.push({
      key: `rule-${rule.id}`,
      d,
      stroke: startChosen ? strokes.chosen : strokes.start,
      dashed: true,
      chip: (
        <Chip
          key={`rule-${rule.id}`}
          at={{ x: mid.x, y: mid.y + seen * 22 }}
          chosen={startChosen}
          tone="start"
          name={`Rule ${String(index + 1)}: ${conditionsWords(rule.when, readables)}`}
          onClick={() => {
            onSelect({ kind: 'start' });
          }}
        >
          <span aria-hidden="true">If</span>
          <span className="truncate">rule {index + 1}</span>
        </Chip>
      ),
    });
  });
  const first = firstId === undefined ? undefined : box(firstId);
  if (first !== undefined) {
    const { d, mid } = startCurve(first);
    arrows.push({
      key: 'start',
      d,
      stroke: startChosen ? strokes.chosen : strokes.start,
      dashed: false,
      chip:
        flow.arrival.length === 0 ? null : (
          <Chip
            key="start-otherwise"
            at={{ x: mid.x, y: mid.y + 22 * (arrivalTargets.get(firstId ?? '') ?? 0) }}
            chosen={startChosen}
            tone="start"
            name="Otherwise, applications start here"
            onClick={() => {
              onSelect({ kind: 'start' });
            }}
          >
            Otherwise
          </Chip>
        ),
    });
  }

  for (const path of flow.paths) {
    const to = box(path.to);
    if (to === undefined) continue;
    const chosen = chosenPath === path.id;
    const stroke = chosen ? strokes.chosen : strokes[tone(path)];
    const conditional = path.when.length > 0;
    const badge = (
      <>
        {conditional && <span aria-hidden="true">If</span>}
        <span className="truncate">{path.label === '' ? 'Move' : path.label}</span>
        {path.signOff !== 'never' && <span aria-hidden="true">✓</span>}
      </>
    );
    const name = [
      path.label === '' ? 'Path' : path.label,
      conditional ? `only when ${conditionsWords(path.when, readables)}` : '',
      path.signOff === 'always' ? 'needs sign-off' : '',
      path.signOff === 'when' ? 'may need sign-off' : '',
    ]
      .filter((part) => part !== '')
      .join(', ');
    const select = () => {
      onSelect({ kind: 'path', id: path.id });
    };
    if (path.from === 'any') {
      // In at the card's top right, clear of the arrow from the start.
      const top = { x: to.x + to.width - 16, y: to.y };
      const above = { x: top.x, y: top.y - 52 };
      arrows.push({
        key: path.id,
        d: `M ${String(above.x)} ${String(above.y)} L ${String(top.x)} ${String(top.y)}`,
        stroke,
        dashed: conditional,
        chip: (
          <Chip
            key={path.id}
            at={{ x: above.x, y: above.y - 4 }}
            chosen={chosen}
            tone={tone(path)}
            name={`From any stage: ${name}`}
            onClick={select}
          >
            <span aria-hidden="true">From any</span>
            {path.signOff !== 'never' && <span aria-hidden="true">✓</span>}
          </Chip>
        ),
      });
      continue;
    }
    const from = box(path.from);
    if (from === undefined) continue;
    const { d, mid } = curve(from, to);
    arrows.push({
      key: path.id,
      d,
      stroke,
      dashed: conditional,
      chip: (
        <Chip key={path.id} at={mid} chosen={chosen} tone={tone(path)} name={name} onClick={select}>
          {badge}
        </Chip>
      ),
    });
  }

  return (
    <div
      role="group"
      aria-label="The flow, drawn"
      className="relative overflow-auto rounded-lg border border-divider bg-canvas"
      style={{
        backgroundImage: 'radial-gradient(var(--color-divider) 1px, transparent 1px)',
        backgroundSize: '16px 16px',
        maxHeight: '70vh',
      }}
    >
      <div className="relative" style={{ width: size.width, height: size.height }}>
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          width={size.width}
          height={size.height}
        >
          <defs>
            {Object.entries(strokes).map(([key, colour]) => (
              <marker
                key={key}
                id={`flow-arrow-${key}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={colour} />
              </marker>
            ))}
          </defs>
          {arrows.map((arrow) => {
            const key =
              Object.entries(strokes).find(([, colour]) => colour === arrow.stroke)?.[0] ?? 'plain';
            return (
              <path
                key={arrow.key}
                d={arrow.d}
                fill="none"
                stroke={arrow.stroke}
                strokeWidth={arrow.stroke === strokes.chosen ? 2.5 : 1.75}
                strokeDasharray={arrow.dashed ? '6 5' : undefined}
                markerEnd={`url(#flow-arrow-${key})`}
              />
            );
          })}
        </svg>
        <button
          type="button"
          aria-pressed={startChosen}
          onClick={() => {
            onSelect({ kind: 'start' });
          }}
          style={{ left: START.x, top: START.y, width: START.width, height: START.height }}
          className={cx(
            'absolute flex flex-col items-center justify-center rounded-full border bg-info-soft px-3 text-center',
            'text-sm font-medium text-info shadow-(--shadow-raised)',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            startChosen ? 'border-focus ring-2 ring-focus/30' : 'border-info',
          )}
        >
          Sent
          <span className="text-xs font-normal">
            {flow.arrival.length === 0
              ? 'starts first'
              : `${String(flow.arrival.length)} rule${flow.arrival.length === 1 ? '' : 's'}`}
          </span>
          <span className="sr-only">. Choose where sent applications start</span>
        </button>
        {stages.map((stage) => (
          <StageCard
            key={stage.id}
            stage={stage}
            place={placeOf(flow, stages, stage.id)}
            flow={flow}
            options={options}
            first={stage.id === firstId}
            chosen={selection?.kind === 'stage' && selection.id === stage.id}
            drawing={drawing}
            onSelect={() => {
              onSelect({ kind: 'stage', id: stage.id });
            }}
            onPlace={(x, y) => {
              onPlace(stage.id, x, y);
            }}
            onDraw={() => {
              onDraw(stage.id);
            }}
            onDrawTo={() => {
              onDrawTo(stage.id);
            }}
          />
        ))}
        {arrows.map((arrow) => arrow.chip)}
      </div>
    </div>
  );
}
