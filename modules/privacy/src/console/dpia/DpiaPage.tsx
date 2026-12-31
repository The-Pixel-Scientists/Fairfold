// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  CheckboxGroup,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SaidNotice,
  Select,
  Stats,
  Tag,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import {
  createDpia,
  getDpia,
  listProcessingActivities,
  updateDpia,
} from '../../contracts/index.ts';
import type { Dpia } from '../../contracts/index.ts';
import { useOnce, useRead, useRegulator, useZone } from '../hooks.ts';
import { Options, Reading } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import {
  answerWords,
  dpiaWords,
  formatDate,
  formatMoment,
  likelihoodWords,
  severityWords,
} from '../words.ts';
import { screeningItems } from './screening.ts';
import { SignOffDialog } from './SignOffDialog.tsx';
import { riskLevel, riskLevelWords, verdictOf } from './verdict.ts';
import type { RiskLevel } from './verdict.ts';

const levelTones = { low: 'neutral', medium: 'warning', high: 'danger' } as const;

/** What the DPIA shows so far, from the draft as it is (#308). */
function Verdict({ draft }: { draft: Draft }) {
  const verdict = verdictOf(
    draft,
    screeningItems.map(({ id }) => id),
    useRegulator(),
  );
  return (
    <Panel title="What it shows so far">
      <div className="flex flex-col gap-4">
        <Stats
          label="Risks by level"
          items={(['high', 'medium', 'low'] as const).map((level: RiskLevel) => ({
            label: riskLevelWords[level],
            value: verdict.levels[level],
          }))}
        />
        <ul className="flex max-w-2xl list-disc flex-col gap-2 pl-5 text-body text-ink">
          {verdict.says.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

interface Risk {
  id: string;
  description: string;
  likelihood: string;
  severity: string;
  mitigation: string;
}

interface Draft {
  title: string;
  activityIds: string[];
  screening: Record<string, string>;
  risks: Risk[];
  dpoAdvice: string;
  status: string;
}

const FIELDS = ['title', 'processingActivityIds', 'dpoAdvice', 'status'];

const blank: Draft = {
  title: '',
  activityIds: [],
  screening: {},
  risks: [],
  dpoAdvice: '',
  status: 'draft',
};

const draftOf = (dpia: Dpia): Draft => ({
  title: dpia.title,
  activityIds: dpia.processingActivityIds,
  screening: dpia.screening,
  risks: dpia.risks,
  dpoAdvice: dpia.dpoAdvice,
  status: dpia.status === 'in_review' ? 'in_review' : 'draft',
});

/** A new risk's stable id, kept as the risk is edited. */
const riskId = () => `r_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

const loadDpia = (dpiaId: string) => call(getDpia, { params: { dpiaId } });

/** Processing activities to link, for members who may read them; null when they may not. */
const loadActivities = () =>
  call(listProcessingActivities, { query: {} }).then(
    ({ activities }) => activities,
    () => null,
  );

function Form({ dpia }: { dpia: Dpia | null }) {
  const zone = useZone();
  const navigate = useNavigate();
  const once = useOnce();
  const activities = useRead(loadActivities);
  const [saved, setSaved] = useState<Dpia | null>(dpia);
  const initial = saved === null ? blank : draftOf(saved);
  const [draft, setDraft] = useState<Draft>(initial);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [done, setDone] = useState(false);
  const [changed, setChanged] = useState(false);
  const focusId = useRef<string | null>(null);

  useEffect(() => {
    if (focusId.current !== null) {
      document.getElementById(focusId.current)?.focus();
      focusId.current = null;
    }
  });

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useLeaveGuard(dirty && createdId === null);
  useEffect(() => {
    if (createdId !== null) navigate(viewPath('dpia', createdId));
  }, [createdId, navigate]);

  const change = (next: Partial<Draft>) => {
    setDone(false);
    setDraft({ ...draft, ...next });
  };
  const changeRisk = (id: string, next: Partial<Risk>) => {
    change({ risks: draft.risks.map((risk) => (risk.id === id ? { ...risk, ...next } : risk)) });
  };

  const addRisk = () => {
    const id = riskId();
    change({
      risks: [
        ...draft.risks,
        { id, description: '', likelihood: 'possible', severity: 'significant', mitigation: '' },
      ],
    });
    focusId.current = `${id}-description`;
  };
  /** Keeps focus in the list: the next risk, the one before, or the add button when none remain. */
  const removeRisk = (index: number) => {
    const risks = draft.risks.filter((_, at) => at !== index);
    change({ risks });
    const neighbour = risks[index] ?? risks[index - 1];
    focusId.current = neighbour === undefined ? 'add-risk' : `${neighbour.id}-description`;
  };

  const opened = useOpened(saved);
  const form = useSubmit(FIELDS, () =>
    once(async (idempotencyKey) => {
      const body = {
        title: draft.title,
        processingActivityIds: draft.activityIds,
        screening: draft.screening,
        risks: draft.risks,
        dpoAdvice: draft.dpoAdvice,
      };
      if (saved === null) {
        const created = await call(createDpia, {
          body,
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        });
        setCreatedId(created.id);
        return;
      }
      const updated = await opened((options) =>
        call(
          updateDpia,
          { params: { dpiaId: saved.id }, body: { ...body, status: draft.status } },
          options,
        ),
      );
      setSaved(updated);
      setDraft(draftOf(updated));
      setDone(true);
    }),
  );

  const signable = saved !== null && (saved.status === 'draft' || saved.status === 'in_review');
  const options = activities.state.status === 'ready' ? activities.state.value : null;

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[
          { label: 'Data protection impact assessments', to: viewPath('dpias') },
          { label: saved?.title ?? 'New DPIA' },
        ]}
        title={saved?.title ?? 'New DPIA'}
        description={
          saved === null
            ? 'Start with the screening questions, then describe the risks and how you will reduce them.'
            : `${dpiaWords[saved.status]}${
                saved.signOff === null
                  ? ''
                  : `. Signed off at ${formatMoment(saved.signOff.signedOffAt, zone)}; review on ${formatDate(saved.signOff.reviewOn)}`
              }`
        }
        actions={
          signable &&
          (dirty ? (
            <p className="text-body text-muted">Save your changes before you sign off.</p>
          ) : (
            <Button
              onClick={() => {
                setSigning(true);
              }}
            >
              Sign off DPIA
            </Button>
          ))
        }
      />
      {saved !== null && (saved.status === 'signed_off' || saved.status === 'review_due') && (
        <Notice tone="info" title="This DPIA is signed off">
          <p>Saving changes reopens it as a draft. It needs signing off again.</p>
        </Notice>
      )}
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {changed
          ? 'This DPIA has changed since you opened it, so it is not signed off. Read what it says now, then sign it off.'
          : ''}
      </p>
      <SaidNotice>{done ? 'DPIA saved.' : ''}</SaidNotice>
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <Verdict draft={draft} />
        <Panel title="About this assessment">
          <div className="flex max-w-2xl flex-col gap-4">
            <FormField label="Title" id="title" error={form.errorFor('title')}>
              <Input
                name="title"
                value={draft.title}
                onChange={(event) => {
                  change({ title: event.target.value });
                }}
              />
            </FormField>
            {/* A signed-off DPIA reopens as a draft when saved, so it offers no status to pick. */}
            {signable && (
              <FormField label="Status" id="status" error={form.errorFor('status')}>
                <Select
                  name="status"
                  value={draft.status}
                  onChange={(event) => {
                    change({ status: event.target.value });
                  }}
                >
                  <Options words={{ draft: dpiaWords.draft, in_review: dpiaWords.in_review }} />
                </Select>
              </FormField>
            )}
            {options !== null && options.length > 0 && (
              <CheckboxGroup
                legend="Processing activities it covers"
                id="processingActivityIds"
                name="processingActivityIds"
                values={draft.activityIds}
                onValuesChange={(activityIds) => {
                  change({ activityIds });
                }}
                options={options.map(({ id, name }) => ({ value: id, label: name }))}
                error={form.errorFor('processingActivityIds')}
              />
            )}
          </div>
        </Panel>
        <Panel title="Screening questions">
          <div className="flex max-w-2xl flex-col gap-4">
            {screeningItems.map((item) => (
              <RadioGroup
                key={item.id}
                legend={item.text}
                name={item.id}
                value={draft.screening[item.id] ?? ''}
                onValueChange={(value) => {
                  change({ screening: { ...draft.screening, [item.id]: value } });
                }}
                options={Object.entries(answerWords).map(([value, label]) => ({ value, label }))}
              />
            ))}
          </div>
        </Panel>
        <Panel
          title="Risks"
          actions={
            <Button id="add-risk" onClick={addRisk}>
              Add risk
            </Button>
          }
        >
          {draft.risks.length === 0 ? (
            <p className="text-body text-muted">
              No risks yet. Add each risk to people, how likely it is, how severe, and what you will
              do to reduce it.
            </p>
          ) : (
            <ol className="flex flex-col gap-6">
              {draft.risks.map((risk, index) => (
                <li
                  key={risk.id}
                  className="flex max-w-2xl flex-col gap-3 border-b border-divider pb-6 last:border-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-body font-semibold">Risk {index + 1}</h3>
                    <Tag tone={levelTones[riskLevel(risk.likelihood, risk.severity)]}>
                      {riskLevelWords[riskLevel(risk.likelihood, risk.severity)]}
                    </Tag>
                  </div>
                  <FormField label="The risk" id={`${risk.id}-description`}>
                    <Textarea
                      value={risk.description}
                      onChange={(event) => {
                        changeRisk(risk.id, { description: event.target.value });
                      }}
                    />
                  </FormField>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="How likely" id={`${risk.id}-likelihood`}>
                      <Select
                        value={risk.likelihood}
                        onChange={(event) => {
                          changeRisk(risk.id, { likelihood: event.target.value });
                        }}
                      >
                        <Options words={likelihoodWords} />
                      </Select>
                    </FormField>
                    <FormField label="How severe" id={`${risk.id}-severity`}>
                      <Select
                        value={risk.severity}
                        onChange={(event) => {
                          changeRisk(risk.id, { severity: event.target.value });
                        }}
                      >
                        <Options words={severityWords} />
                      </Select>
                    </FormField>
                  </div>
                  <FormField label="How you will reduce it" id={`${risk.id}-mitigation`} optional>
                    <Textarea
                      value={risk.mitigation}
                      onChange={(event) => {
                        changeRisk(risk.id, { mitigation: event.target.value });
                      }}
                    />
                  </FormField>
                  <div>
                    <Button
                      variant="quiet"
                      aria-label={`Remove risk ${String(index + 1)}`}
                      onClick={() => {
                        removeRisk(index);
                      }}
                    >
                      Remove risk
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title="Advice from your data protection officer">
          <div className="max-w-2xl">
            <FormField label="Advice" id="dpoAdvice" optional error={form.errorFor('dpoAdvice')}>
              <Textarea
                name="dpoAdvice"
                value={draft.dpoAdvice}
                onChange={(event) => {
                  change({ dpoAdvice: event.target.value });
                }}
              />
            </FormField>
          </div>
        </Panel>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save DPIA
          </Button>
        </div>
      </form>
      {saved !== null && (
        <SignOffDialog
          open={signing}
          onClose={() => {
            setSigning(false);
          }}
          dpiaId={saved.id}
          signing={opened}
          onChanged={async () => {
            // The form goes on from the copy it now shows, so signing off again needs that one.
            const now = await opened(() => loadDpia(saved.id));
            setSaved(now);
            setDraft(draftOf(now));
            setChanged(true);
          }}
          onSigned={(signed) => {
            setSaved(signed);
            setDraft(draftOf(signed));
            setChanged(false);
          }}
        />
      )}
    </div>
  );
}

export function DpiaPage({ dpiaId }: { dpiaId: string }) {
  return dpiaId === 'new' ? <Form dpia={null} /> : <Existing dpiaId={dpiaId} />;
}

function Existing({ dpiaId }: { dpiaId: string }) {
  const { state, reload } = useRead(loadDpia, dpiaId);
  return (
    <Reading state={state} label="Loading DPIA" retry={reload}>
      {(dpia) => <Form key={dpia.id} dpia={dpia} />}
    </Reading>
  );
}
