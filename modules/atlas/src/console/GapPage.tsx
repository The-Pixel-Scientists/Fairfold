// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  LongText,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { addGapNote, getGapHistory, regionName } from '../contracts/index.ts';
import type { Gap } from '../contracts/index.ts';
import { EditGapDialog } from './GapDialogs.tsx';
import { loadGap } from './loaders.ts';
import { Gate, LinkButton, Said, useParam } from './Page.tsx';
import { ATLAS_PATH, GAPS_PATH, GRANTS_PATH, withChoices } from './paths.ts';
import { naming, topField } from './problems.ts';
import { count, formatDay, money, number, span } from './words.ts';

interface FigureRow {
  readonly key: string;
  readonly when: string;
  readonly years: string;
  readonly grants: number;
  readonly amountMinor: number;
  readonly ownGrants: number;
  readonly ownAmountMinor: number;
}

function figuresOf(gap: Gap): FigureRow[] {
  const years = span(gap.from, gap.to);
  return [
    { key: 'then', when: `When it was noted, ${formatDay(gap.notedAt)}`, years, ...gap.then },
    ...(gap.now === null ? [] : [{ key: 'now', when: "In today's data", years, ...gap.now }]),
    ...(gap.since === null
      ? []
      : [
          {
            key: 'since',
            when: 'In the years after',
            years: span(gap.since.from, gap.since.to),
            grants: gap.since.grants,
            amountMinor: gap.since.amountMinor,
            ownGrants: gap.since.ownGrants,
            ownAmountMinor: gap.since.ownAmountMinor,
          },
        ]),
  ];
}

/** Whether anybody has stepped in, in one sentence. */
function movement({ then, now, since }: Gap): string {
  const more = (now === null ? 0 : now.grants - then.grants) + (since?.grants ?? 0);
  if (now === null) {
    return 'The workspace has changed its currency since, so the figures cannot be set side by side.';
  }
  if (more > 0) return `Other funders have added ${count(more, 'grant')} since it was noted.`;
  if (more < 0) return `${count(-more, 'grant')} fewer is on record than when it was noted.`;
  if (now.amountMinor !== then.amountMinor) {
    return 'The number of grants is the same as when it was noted, and the money has changed.';
  }
  return 'Nothing has changed since it was noted.';
}

function Figures({ gap }: { gap: Gap }) {
  const { currency } = gap;
  const columns: readonly Column<FigureRow>[] = [
    { key: 'when', header: 'When', rowHeader: true, cell: (row) => row.when },
    { key: 'years', header: 'Years of grants', cell: (row) => row.years },
    { key: 'grants', header: "Others' grants", align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'amount',
      header: "Others' money",
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
    { key: 'own', header: 'Our grants', align: 'end', cell: (row) => number(row.ownGrants) },
    {
      key: 'ownAmount',
      header: 'Our money',
      align: 'end',
      cell: (row) => money(row.ownAmountMinor, currency),
    },
  ];
  return (
    <Panel
      title="Then and now"
      actions={
        <LinkButton
          to={withChoices(GRANTS_PATH, {
            from: gap.from.year,
            to: gap.since?.to.year ?? gap.to.year,
            place: (gap.place ?? undefined) as Parameters<typeof withChoices>[1]['place'],
            theme: gap.theme?.id,
          })}
        >
          See the grants
        </LinkButton>
      }
    >
      <p className="max-w-prose text-body text-ink">{movement(gap)}</p>
      <DataTable
        caption="Figures when noted and since"
        captionHidden
        columns={columns}
        rows={figuresOf(gap)}
        rowKey={(row) => row.key}
      />
    </Panel>
  );
}

function Notes({ gap, onAdded }: { gap: Gap; onAdded: () => void }) {
  const manage = useCan('atlas.gaps.manage');
  const [body, setBody] = useState('');
  const form = useSubmit(
    ['body'],
    naming(topField, async () => {
      await call(addGapNote, { params: { gapId: gap.id }, body: { body } });
      setBody('');
      onAdded();
    }),
  );
  return (
    <Panel title="Notes">
      {gap.notes.length === 0 ? (
        <p className="text-body text-muted">No notes yet.</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider">
          {gap.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-1 py-3 first:pt-0">
              <LongText label="the note">{note.body}</LongText>
              <p className="text-sm text-muted">
                {note.by ?? 'A former member'}, {formatDay(note.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            id="body"
            label="Add a note"
            hint="What you found out or did. Leave out anything that says who a person is."
            error={form.errorFor('body')}
          >
            <Textarea
              rows={3}
              value={body}
              onChange={(event) => {
                setBody(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Add note
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function GapView({ gap, onChanged }: { gap: Gap; onChanged: (words: string) => void }) {
  useRecordTitle(gap.title);
  const manage = useCan('atlas.gaps.manage');
  const [editing, setEditing] = useState(false);
  const history = useCallback(
    (query: RecordHistoryQuery) => call(getGapHistory, { params: { gapId: gap.id }, query }),
    [gap.id],
  );
  return (
    <>
      <PageHeader
        title={gap.title}
        eyebrow={
          <Tag tone={gap.stage.closes ? 'neutral' : gap.reviewDue ? 'warning' : 'info'}>
            {gap.reviewDue ? `${gap.stage.name}, time to look again` : gap.stage.name}
          </Tag>
        }
        breadcrumbs={[
          { label: 'Funding Map', to: ATLAS_PATH },
          { label: 'Gaps', to: GAPS_PATH },
          { label: gap.title },
        ]}
        actions={
          manage && (
            <Button
              variant="primary"
              onClick={() => {
                setEditing(true);
              }}
            >
              Change or move on
            </Button>
          )
        }
      />
      <Panel title="About it">
        <SummaryList
          items={[
            { term: 'Place', value: gap.place === null ? 'Anywhere' : regionName(gap.place) },
            { term: 'Theme', value: gap.theme?.name ?? 'Any theme' },
            {
              term: 'Why it matters',
              value:
                gap.why === null ? 'Not said' : <LongText label="the reason">{gap.why}</LongText>,
            },
            {
              term: 'Looked after by',
              value: gap.owner === null ? 'Nobody yet' : (gap.owner.name ?? 'Someone who has left'),
            },
            {
              term: 'Look again on',
              value: gap.reviewOn === null ? 'No date' : formatDay(gap.reviewOn),
            },
            {
              term: 'Noted',
              value: `${formatDay(gap.notedAt)}${gap.notedBy === null ? '' : `, by ${gap.notedBy}`}`,
            },
            ...(gap.closedAt === null
              ? []
              : [{ term: 'Finished', value: formatDay(gap.closedAt) }]),
          ]}
        />
      </Panel>
      <Figures gap={gap} />
      <Notes
        gap={gap}
        onAdded={() => {
          onChanged('Note added.');
        }}
      />
      <RecordHistory
        key={`${String(gap.notes.length)} ${gap.stage.id}`}
        load={history}
        what="this gap"
        currency={gap.currency}
      />
      {editing && (
        <EditGapDialog
          gap={gap}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={() => {
            setEditing(false);
            onChanged('Gap saved.');
          }}
        />
      )}
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadGap, useParam('gapId'));
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the gap" retry={retry}>
        {(gap) => (
          <GapView
            gap={gap}
            onChanged={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function GapPage() {
  return (
    <Gate permission="atlas.map.read" title="Gap">
      <Page />
    </Gate>
  );
}
