// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why applications are not funded, in the organisation's own words (ADR
// 0115): `/decision-reasons`. How often each reason is given, then the list
// itself to name, order, add to and switch off.

import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  Select,
  useAnnounce,
  useCan,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSearch,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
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

import {
  decisionReasonsInputSchema,
  MAX_REASONS_LISTED,
  reasonFiguresQuerySchema,
} from '../../contracts/index.ts';
import type { SavedDecisionReasons } from '../../contracts/index.ts';
import { loadProgrammes } from '../programme/loaders.ts';
import { ManagePage } from '../programme/Page.tsx';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { refuseUnless } from '../programme/problems.ts';
import { loadReasonFigures, loadReasons, saveReasons } from './loaders.ts';
import { DECISION_REASONS_PATH } from './paths.ts';
import { ReasonTotals } from './ReasonTotals.tsx';

const TITLE = 'Reasons for decisions';

type Listed = SavedDecisionReasons['reasons'][number];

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

function Figures() {
  const search = useSearch(reasonFiguresQuerySchema);
  const query = search.success ? search.data : {};
  const navigate = useNavigate();
  const show = (next: string) => {
    navigate(`${DECISION_REASONS_PATH}${next}`, { replace: true });
  };
  const programmes = useLoad(loadProgrammes);
  const listed = programmes.state.status === 'ready' ? programmes.state.value.programmes : [];
  const ofRound = listed.find(({ rounds }) => rounds.some(({ id }) => id === query.roundId));
  const programme =
    ofRound ??
    listed.find(({ id }) => id === query.programmeId) ??
    (listed.length === 1 ? listed[0] : undefined);
  const rounds = programme?.rounds ?? [];
  const { state, retry } = useLoad(
    loadReasonFigures,
    query.roundId !== undefined
      ? `roundId=${query.roundId}`
      : query.programmeId !== undefined
        ? `programmeId=${query.programmeId}`
        : '',
  );
  return (
    <Panel title="How often each is given">
      <div className="flex flex-wrap gap-4">
        {listed.length > 1 && (
          <FormField label="Programme" className="w-full max-w-sm">
            <Select
              value={programme?.id ?? ''}
              onChange={(event) => {
                const { value } = event.currentTarget;
                show(value === '' ? '' : `?programmeId=${value}`);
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
        {rounds.length > 0 && (
          <FormField label="Round" className="w-full max-w-sm">
            <Select
              value={query.roundId ?? ''}
              onChange={(event) => {
                const { value } = event.currentTarget;
                show(value === '' ? `?programmeId=${programme?.id ?? ''}` : `?roundId=${value}`);
              }}
            >
              <option value="">Every round</option>
              {rounds.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>
      <WhenLoaded state={state} label="Loading the figures" retry={retry}>
        {(figures) => <ReasonTotals figures={figures} />}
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
