// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risks on one application or grant (#198): live risks first, highest
// rated first, each with its kind, rating, owner and next review, and the
// way it has moved a click away. Staff who triage applications record a
// risk, change its details and review it.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  DateInput,
  Disclosure,
  FormField,
  Input,
  LongText,
  Panel,
  Select,
  Tag,
  Textarea,
  useCan,
  useLoad,
  WhenLoaded,
  SaidNotice,
  useTenantDay,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  addRisk,
  changeRisk,
  reviewRisk,
  riskBand,
  riskScales,
  riskStatuses,
} from '../../contracts/index.ts';
import type {
  Risk,
  RiskCategory,
  RiskList,
  RiskReview,
  RiskStatus,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadMentionable } from '../submissions/notes/loaders.ts';
import { RiskMatrix } from './RiskMatrix.tsx';
import {
  bandTones,
  loadRisks,
  ratingText,
  riskCategoryKeys,
  statusTones,
  trendText,
  useRiskCategoryWord,
} from './words.ts';

const nameOf = (person: { name: string | null } | null) =>
  person === null ? 'No one yet' : (person.name ?? 'A former member');

const statusKeys = Object.keys(riskStatuses) as RiskStatus[];

const failed = (error: unknown) => asProblem(error)?.detail ?? 'Something went wrong. Try again.';

interface ReviewDraft {
  likelihood: number;
  impact: number;
  status: RiskStatus;
  mitigation: string;
  reviewOn: string | null;
}

function ScoreSelect({
  id,
  label,
  names,
  value,
  onChange,
}: {
  id: string;
  label: string;
  names: readonly string[];
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <FormField id={id} label={label}>
      <Select
        value={String(value)}
        onChange={(event) => {
          onChange(Number(event.currentTarget.value));
        }}
      >
        {names.map((name, index) => (
          <option key={name} value={String(index + 1)}>
            {String(index + 1)}: {name}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function ReviewFields({
  idPrefix,
  draft,
  onChange,
}: {
  idPrefix: string;
  draft: ReviewDraft;
  onChange: (next: ReviewDraft) => void;
}) {
  const rating = draft.likelihood * draft.impact;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <ScoreSelect
          id={`${idPrefix}-likelihood`}
          label="Likelihood"
          names={riskScales.likelihood}
          value={draft.likelihood}
          onChange={(likelihood) => {
            onChange({ ...draft, likelihood });
          }}
        />
        <ScoreSelect
          id={`${idPrefix}-impact`}
          label="Impact"
          names={riskScales.impact}
          value={draft.impact}
          onChange={(impact) => {
            onChange({ ...draft, impact });
          }}
        />
      </div>
      <p className="flex items-center gap-2 text-body text-muted">
        Rating <Tag tone={bandTones[riskBand(rating)]}>{ratingText(rating)}</Tag>
      </p>
      <FormField id={`${idPrefix}-status`} label="Where it stands">
        <Select
          value={draft.status}
          onChange={(event) => {
            onChange({ ...draft, status: event.currentTarget.value as RiskStatus });
          }}
        >
          {statusKeys.map((key) => (
            <option key={key} value={key}>
              {riskStatuses[key]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id={`${idPrefix}-mitigation`}
        label="What is being done about it"
        optional
        hint="Who is doing what, and by when."
      >
        <Textarea
          rows={3}
          value={draft.mitigation}
          onChange={(event) => {
            onChange({ ...draft, mitigation: event.currentTarget.value });
          }}
        />
      </FormField>
      <DateInput
        legend="Look at it again on (optional)"
        id={`${idPrefix}-review-on`}
        value={draft.reviewOn}
        onChange={(reviewOn) => {
          onChange({ ...draft, reviewOn });
        }}
      />
    </>
  );
}

const day = /^\d{4}-\d{2}-\d{2}$/;

function OwnerSelect({
  id,
  submissionId,
  value,
  onChange,
}: {
  id: string;
  submissionId: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const { state } = useLoad(loadMentionable, submissionId);
  const members = state.status === 'ready' ? state.value.members : [];
  return (
    <FormField
      id={id}
      label="Owner"
      optional
      hint="Anyone at your organisation who can view submissions."
    >
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value="">No owner yet</option>
        {members.map((each) => (
          <option key={each.membershipId} value={each.membershipId}>
            {each.name ?? 'A member with no name yet'}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function DetailsFields({
  idPrefix,
  submissionId,
  details,
  onChange,
}: {
  idPrefix: string;
  submissionId: string;
  details: { category: RiskCategory; title: string; description: string; ownerId: string };
  onChange: (next: {
    category: RiskCategory;
    title: string;
    description: string;
    ownerId: string;
  }) => void;
}) {
  const categoryWord = useRiskCategoryWord();
  return (
    <>
      <FormField id={`${idPrefix}-category`} label="Kind of risk">
        <Select
          value={details.category}
          onChange={(event) => {
            onChange({ ...details, category: event.currentTarget.value as RiskCategory });
          }}
        >
          {riskCategoryKeys.map((key) => (
            <option key={key} value={key}>
              {categoryWord(key)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id={`${idPrefix}-title`}
        label="Risk"
        hint="A short name, such as Lead partner withdraws."
      >
        <Input
          value={details.title}
          maxLength={200}
          onChange={(event) => {
            onChange({ ...details, title: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id={`${idPrefix}-description`}
        label="What could happen"
        optional
        hint="The cause and what it would mean for the work."
      >
        <Textarea
          rows={3}
          value={details.description}
          onChange={(event) => {
            onChange({ ...details, description: event.currentTarget.value });
          }}
        />
      </FormField>
      <OwnerSelect
        id={`${idPrefix}-owner`}
        submissionId={submissionId}
        value={details.ownerId}
        onChange={(ownerId) => {
          onChange({ ...details, ownerId });
        }}
      />
    </>
  );
}

function FormShell({
  label,
  busy,
  problem,
  onSubmit,
  onCancel,
  children,
}: {
  label: string;
  busy: boolean;
  problem: string;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="flex flex-col gap-4 rounded-md border border-divider bg-canvas p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      {children}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {label}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const freshReview = (from?: RiskReview): ReviewDraft => ({
  likelihood: from?.likelihood ?? 3,
  impact: from?.impact ?? 3,
  status: from?.status ?? 'open',
  mitigation: from?.mitigation ?? '',
  reviewOn: null,
});

function badDate(value: string | null): boolean {
  return value !== null && value !== '' && !day.test(value);
}

function NewRiskForm({
  submissionId,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  onSaved: (next: RiskList) => void;
  onCancel: () => void;
}) {
  const [details, setDetails] = useState({
    category: 'delivery' as RiskCategory,
    title: '',
    description: '',
    ownerId: '',
  });
  const [review, setReview] = useState<ReviewDraft>(freshReview());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <FormShell
      label="Record the risk"
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (details.title.trim() === '') {
          setProblem('Enter a short name for the risk.');
          return;
        }
        if (badDate(review.reviewOn)) {
          setProblem('Enter the date to look at it again, such as 1 4 2027, or leave it blank.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(addRisk, {
          params: { submissionId },
          body: {
            ...details,
            ownerId: details.ownerId === '' ? null : details.ownerId,
            review: { ...review, reviewOn: review.reviewOn === '' ? null : review.reviewOn },
          },
        })
          .then(onSaved)
          .catch((error: unknown) => {
            setProblem(failed(error));
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      <DetailsFields
        idPrefix="new-risk"
        submissionId={submissionId}
        details={details}
        onChange={setDetails}
      />
      <ReviewFields idPrefix="new-risk" draft={review} onChange={setReview} />
    </FormShell>
  );
}

function ReviewForm({
  submissionId,
  risk,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  risk: Risk;
  onSaved: (next: RiskList) => void;
  onCancel: () => void;
}) {
  const [review, setReview] = useState<ReviewDraft>(freshReview(risk.current));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <FormShell
      label="Save the review"
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (badDate(review.reviewOn)) {
          setProblem('Enter the date to look at it again, such as 1 4 2027, or leave it blank.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(reviewRisk, {
          params: { submissionId, riskId: risk.id },
          body: { ...review, reviewOn: review.reviewOn === '' ? null : review.reviewOn },
        })
          .then(onSaved)
          .catch((error: unknown) => {
            setProblem(failed(error));
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      <ReviewFields idPrefix={`review-${risk.id}`} draft={review} onChange={setReview} />
    </FormShell>
  );
}

function EditForm({
  submissionId,
  risk,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  risk: Risk;
  onSaved: (next: RiskList) => void;
  onCancel: () => void;
}) {
  const opened = useOpened(risk);
  const [details, setDetails] = useState({
    category: (riskCategoryKeys.includes(risk.category as RiskCategory)
      ? risk.category
      : 'delivery') as RiskCategory,
    title: risk.title,
    description: risk.description,
    ownerId: risk.owner?.membershipId ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <FormShell
      label="Save the changes"
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (details.title.trim() === '') {
          setProblem('Enter a short name for the risk.');
          return;
        }
        setBusy(true);
        setProblem('');
        const params = { submissionId, riskId: risk.id };
        const body = { ...details, ownerId: details.ownerId === '' ? null : details.ownerId };
        opened((options) => call(changeRisk, { params, body }, options))
          .then(onSaved)
          .catch((error: unknown) => {
            setProblem(failed(error));
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      <DetailsFields
        idPrefix={`edit-${risk.id}`}
        submissionId={submissionId}
        details={details}
        onChange={setDetails}
      />
    </FormShell>
  );
}

function RiskItem({
  submissionId,
  risk,
  canChange,
  onSaved,
}: {
  submissionId: string;
  risk: Risk;
  canChange: boolean;
  onSaved: (next: RiskList, done: string) => void;
}) {
  const today = useTenantToday();
  const tenantDay = useTenantDay();
  const categoryWord = useRiskCategoryWord();
  const [editing, setEditing] = useState<'review' | 'details' | null>(null);
  const { current, history } = risk;
  const previous = history[1]?.rating ?? null;
  const trend = trendText(current.rating, previous);
  const overdue =
    current.status !== 'closed' && current.reviewOn !== null && current.reviewOn < today;
  const columns: readonly Column<RiskReview>[] = [
    {
      key: 'when',
      header: 'Reviewed',
      rowHeader: true,
      cell: (review) => formatDate(tenantDay(review.reviewedAt)),
    },
    {
      key: 'rating',
      header: 'Rating',
      cell: (review) => (
        <Tag tone={bandTones[riskBand(review.rating)]}>{ratingText(review.rating)}</Tag>
      ),
    },
    { key: 'status', header: 'Status', cell: (review) => riskStatuses[review.status] },
    {
      key: 'mitigation',
      header: 'What was being done',
      cell: (review) => (
        <span className="block min-w-48 whitespace-normal">
          {review.mitigation === '' ? 'Nothing recorded' : review.mitigation}
        </span>
      ),
    },
    { key: 'by', header: 'By', cell: (review) => nameOf(review.reviewedBy) },
  ];
  return (
    <li className="flex flex-col gap-3 border-t border-divider pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium tracking-wide text-muted uppercase">
            {categoryWord(risk.category)}
          </span>
          <span className="text-body font-medium wrap-anywhere text-ink">{risk.title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={bandTones[riskBand(current.rating)]}>{ratingText(current.rating)}</Tag>
          <Tag tone={statusTones[current.status]}>{riskStatuses[current.status]}</Tag>
        </div>
      </div>
      <p className="text-sm text-muted">
        Owner: {nameOf(risk.owner)}
        {current.reviewOn !== null && (
          <>
            {' · '}
            <span className={overdue ? 'font-medium text-danger' : undefined}>
              {overdue ? 'Review was due' : 'Next review'} {formatDate(current.reviewOn)}
            </span>
          </>
        )}
        {trend !== null && ` · ${trend}`}
      </p>
      {current.mitigation !== '' && (
        <LongText lines={3} label={`how "${risk.title}" is managed`} className="text-body text-ink">
          {current.mitigation}
        </LongText>
      )}
      <Disclosure
        label={history.length === 1 ? 'Detail' : `Detail and ${String(history.length)} reviews`}
      >
        <div className="flex flex-col gap-3">
          {risk.description !== '' && (
            <LongText
              lines={6}
              label={`the description of "${risk.title}"`}
              className="text-body text-ink"
            >
              {risk.description}
            </LongText>
          )}
          <DataTable
            caption={`How "${risk.title}" has been reviewed`}
            columns={columns}
            rows={history}
            rowKey={(review) => review.id}
          />
        </div>
      </Disclosure>
      {canChange && editing === null && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            aria-label={`Review ${risk.title}`}
            onClick={() => {
              setEditing('review');
            }}
          >
            Review
          </Button>
          <Button
            aria-label={`Edit ${risk.title}`}
            onClick={() => {
              setEditing('details');
            }}
          >
            Edit
          </Button>
        </div>
      )}
      {editing === 'review' && (
        <ReviewForm
          submissionId={submissionId}
          risk={risk}
          onCancel={() => {
            setEditing(null);
          }}
          onSaved={(next) => {
            setEditing(null);
            onSaved(next, 'The review is saved.');
          }}
        />
      )}
      {editing === 'details' && (
        <EditForm
          submissionId={submissionId}
          risk={risk}
          onCancel={() => {
            setEditing(null);
          }}
          onSaved={(next) => {
            setEditing(null);
            onSaved(next, 'The risk is saved.');
          }}
        />
      )}
    </li>
  );
}

function RisksView({ submissionId, initial }: { submissionId: string; initial: RiskList }) {
  const canChange = useCan('grants.applications.triage');
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const live = list.risks.filter((risk) => risk.current.status !== 'closed');
  const closed = list.risks.filter((risk) => risk.current.status === 'closed');
  const shown = showClosed ? list.risks : live;
  const saved = (next: RiskList, done: string) => {
    setList(next);
    setNotice(done);
  };
  return (
    <div className="flex flex-col gap-5">
      <SaidNotice>{notice}</SaidNotice>
      {list.risks.length === 0 && !adding && (
        <p className="text-body text-muted">
          No risks are recorded yet. Record one when something could stop the work, waste the money
          or harm the people it reaches, and review it as the work goes on.
        </p>
      )}
      {live.length > 0 && (
        <RiskMatrix
          risks={live.map((risk) => risk.current)}
          caption="Live risks on this record by likelihood and impact"
        />
      )}
      {shown.length > 0 && (
        <ul className="flex flex-col gap-4" aria-label="Risks">
          {shown.map((risk) => (
            <RiskItem
              key={risk.id}
              submissionId={submissionId}
              risk={risk}
              canChange={canChange}
              onSaved={saved}
            />
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <div>
          <Button
            variant="quiet"
            aria-expanded={showClosed}
            onClick={() => {
              setShowClosed(!showClosed);
            }}
          >
            {showClosed
              ? 'Hide closed risks'
              : `Show ${String(closed.length)} closed risk${closed.length === 1 ? '' : 's'}`}
          </Button>
        </div>
      )}
      {canChange && !adding && (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setNotice('');
              setAdding(true);
            }}
          >
            Record a risk
          </Button>
        </div>
      )}
      {adding && (
        <NewRiskForm
          submissionId={submissionId}
          onCancel={() => {
            setAdding(false);
          }}
          onSaved={(next) => {
            setAdding(false);
            saved(next, 'The risk is recorded.');
          }}
        />
      )}
    </div>
  );
}

/** The risks on an application or grant, with their reviews a click away. */
export function RisksPanel({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadRisks, submissionId);
  return (
    <Panel title="Risks">
      <WhenLoaded state={state} label="Loading the risks" retry={retry}>
        {(list) => <RisksView submissionId={submissionId} initial={list} />}
      </WhenLoaded>
    </Panel>
  );
}
