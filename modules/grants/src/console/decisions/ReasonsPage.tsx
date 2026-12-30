// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why applications are not funded, in the organisation's own words (ADR
// 0115): `/decision-reasons`. How often each reason is given, then the list
// itself to name, order, add to and switch off.

import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  Select,
  Stats,
  useAnnounce,
  useCan,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  Entry,
  moved,
  naming,
  TextField,
  useOpened,
  without,
  wrongIn,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { decisionReasonsInputSchema, MAX_REASONS_LISTED } from '../../contracts/index.ts';
import type { ReasonFigures, SavedDecisionReasons } from '../../contracts/index.ts';
import { loadProgrammes } from '../programme/loaders.ts';
import { ManagePage } from '../programme/Page.tsx';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { refuseUnless } from '../programme/problems.ts';
import { loadReasonFigures, loadReasons, saveReasons } from './loaders.ts';

const TITLE = 'Reasons for decisions';

type Listed = SavedDecisionReasons['reasons'][number];
type Counted = ReasonFigures['reasons'][number];

const BOXES = ['label', 'about'] as const;

const prefix = (index: number) => `reason-${String(index)}-`;
const boxOf = (index: number, box: (typeof BOXES)[number]) => `${prefix(index)}${box}`;

/** `body.reasons.2.about` is the second box of the third reason. */
const partsOf = (field: string) => {
  const [, index = '0', box = 'label'] = /reasons\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return { index: Number(index), box: box === 'about' ? ('about' as const) : ('label' as const) };
};

const boxFor = (field: string): string => {
  const { index, box } = partsOf(field);
  return boxOf(index, box);
};

const rank = (field: string): number => {
  const { index, box } = partsOf(field);
  return index * 2 + (box === 'about' ? 1 : 0);
};

const summaryOf = ({ about, used, given }: Listed): string =>
  [
    ...(used ? [] : ['Not offered.']),
    ...(about === '' ? [] : [about]),
    ...(given === 0 ? [] : [`Given ${given === 1 ? 'once' : `${String(given)} times`}.`]),
  ].join(' ') || 'No explanation';

const columns: readonly Column<Counted>[] = [
  {
    key: 'label',
    header: 'Reason',
    rowHeader: true,
    cell: ({ label }) => <span className="block min-w-48 whitespace-normal">{label}</span>,
  },
  { key: 'declined', header: 'Declined', align: 'end', cell: ({ declined }) => declined },
  { key: 'waitlisted', header: 'Waitlisted', align: 'end', cell: ({ waitlisted }) => waitlisted },
];

function Figures() {
  const [programmeId, setProgrammeId] = useState('');
  const programmes = useLoad(loadProgrammes);
  const { state, retry } = useLoad(loadReasonFigures, programmeId);
  const listed = programmes.state.status === 'ready' ? programmes.state.value.programmes : [];
  return (
    <Panel title="How often each is given">
      {listed.length > 1 && (
        <FormField label="Programme" className="max-w-sm">
          <Select
            value={programmeId}
            onChange={(event) => {
              setProgrammeId(event.currentTarget.value);
            }}
          >
            <option value="">Every programme</option>
            {listed.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <WhenLoaded state={state} label="Loading the figures" retry={retry}>
        {({ decided, withoutReason, withFeedback, reasons }) =>
          decided === 0 ? (
            <EmptyState title="Nothing to count yet">
              <p>Figures appear once somebody records an application as declined or waitlisted.</p>
            </EmptyState>
          ) : (
            <>
              <Stats
                label="Decisions with no award"
                items={[
                  { label: 'Declined or waitlisted', value: decided },
                  { label: 'With no reason', value: withoutReason },
                  { label: 'With feedback', value: withFeedback },
                ]}
              />
              {reasons.length > 0 && (
                <DataTable
                  caption="A decision can give several reasons"
                  columns={columns}
                  rows={reasons}
                  rowKey={({ key }) => key}
                />
              )}
            </>
          )
        }
      </WhenLoaded>
    </Panel>
  );
}

function ReasonsForm({ initial }: { initial: SavedDecisionReasons }) {
  const opened = useOpened(initial);
  const announce = useAnnounce();
  const [saved, setSaved] = useState(initial.reasons);
  const [reasons, setReasons] = useState(initial.reasons);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  useLeaveGuard(JSON.stringify(reasons) !== JSON.stringify(saved));
  const form = useSubmit(
    reasons.flatMap((_, index) => BOXES.map((box) => boxOf(index, box))),
    naming(boxFor, async () => {
      const body = {
        reasons: reasons.map(({ key, label, about, used }) => ({ key, label, about, used })),
      };
      refuseUnless(decisionReasonsInputSchema, body, [], rank);
      const next = await opened((options) => saveReasons(body, options));
      setReasons(next.reasons);
      setSaved(next.reasons);
      setAdded(new Set());
      announce('Reasons saved');
    }),
  );
  const edit = (index: number, part: Partial<Listed>) => {
    setReasons((now) => now.map((one, at) => (at === index ? { ...one, ...part } : one)));
  };
  return (
    <Panel title="Your list">
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <p className="max-w-prose text-body text-muted">
          Whoever records a decision chooses from these. A reason that a decision already gives
          cannot be taken out, only switched off, and a new name shows wherever it was given.
        </p>
        <ol className="flex flex-col divide-y divide-divider">
          {reasons.map((reason, index) => (
            <Entry
              key={reason.key}
              name={reason.label}
              index={index}
              last={index === reasons.length - 1}
              summary={summaryOf(reason)}
              startOpen={added.has(reason.key)}
              wrong={wrongIn(form, prefix(index))}
              onMove={(to) => {
                setReasons(moved(reasons, index, to));
              }}
              onRemove={
                reason.given > 0 || reasons.length === 1
                  ? undefined
                  : () => {
                      setReasons(without(reasons, index));
                    }
              }
            >
              <TextField
                form={form}
                id={boxOf(index, 'label')}
                label="Name"
                value={reason.label}
                onChange={(label) => {
                  edit(index, { label });
                }}
              />
              <FormField
                id={boxOf(index, 'about')}
                label="What it means"
                hint="One line, shown under the name to whoever records the decision."
                optional
                error={form.errorFor(boxOf(index, 'about'))}
              >
                <Input
                  value={reason.about}
                  onChange={(event) => {
                    edit(index, { about: event.currentTarget.value });
                  }}
                />
              </FormField>
              <Checkbox
                label="Offer this reason"
                checked={reason.used}
                onCheckedChange={(used) => {
                  edit(index, { used });
                }}
              />
            </Entry>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {reasons.length < MAX_REASONS_LISTED && (
            <Button
              onClick={() => {
                const key = crypto.randomUUID();
                setAdded((now) => new Set(now).add(key));
                setReasons([...reasons, { key, label: '', about: '', used: true, given: 0 }]);
              }}
            >
              Add a reason
            </Button>
          )}
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save the reasons
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Loaded() {
  const canRecord = useCan('grants.decisions.record');
  const { state, retry } = useLoad(loadReasons);
  return (
    <>
      {canRecord && <Figures />}
      <WhenLoaded state={state} label="Loading the reasons" retry={retry}>
        {(reasons) => <ReasonsForm initial={reasons} />}
      </WhenLoaded>
    </>
  );
}

export default function ReasonsPage() {
  return (
    <ManagePage title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Programmes', to: PROGRAMMES_PATH }, { label: TITLE }]}
        description="Why applications are declined or waitlisted, in your own words. Applicants do not see these in the portal, but a copy of their data has them once a decision is released. What they are told is the feedback."
      />
      <Loaded />
    </ManagePage>
  );
}
