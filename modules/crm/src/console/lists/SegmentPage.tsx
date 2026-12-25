// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Dialog,
  EmptyState,
  ErrorSummary,
  PageHeader,
  Panel,
  Tag,
  WhenLoaded,
  useCan,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Segment, SegmentField } from '../../contracts/index.ts';
import { useParam } from '../Gate.tsx';
import { PartyLink } from '../labels.tsx';
import { Needs } from '../Needs.tsx';
import { Outcome } from '../Outcome.tsx';
import { usePaged } from '../paged.ts';
import { PagedTable } from '../PagedTable.tsx';
import { SEGMENTS_PATH } from '../paths.ts';
import { useRelationshipKindChoices } from '../relationships/kinds.ts';
import { kindWords } from '../words.ts';
import { loadLists, loadSegment, loadSegmentMembers, stopSegment } from './api.ts';
import { ownFieldChoices, useOwnFields } from './ownFields.ts';
import { SegmentBuilder } from './SegmentBuilder.tsx';
import { fieldLabels, operatorLabels, valueChoices } from './words.ts';
import type { Choice } from './words.ts';

type Member = Awaited<ReturnType<typeof loadSegmentMembers>>['items'][number];

const columns: readonly Column<Member>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (member) => <PartyLink kind={member.kind} id={member.partyId} />,
  },
  { key: 'kind', header: 'Kind', cell: (member) => kindWords[member.kind] },
];

/**
 * A filter in words, such as "Kind is Organisation". A list, a kind of
 * relationship and an own field's choice read by their names, once loaded.
 */
function filterWords(
  filter: Segment['filters'][string],
  own: ReturnType<typeof ownFieldChoices>,
  named: Choice,
): string {
  if (filter.field === 'own_field') {
    const choice = own.find(({ value }) => value === filter.value);
    return choice === undefined
      ? `${fieldLabels.own_field} ${operatorLabels[filter.operator]} a choice no longer offered`
      : `${choice.field} ${operatorLabels[filter.operator]} ${choice.choice}`;
  }
  const value =
    (valueChoices(filter.field) ?? named).find((choice) => choice.value === filter.value)?.label ??
    (filter.field === 'list'
      ? 'the chosen list'
      : filter.field === 'relationship'
        ? 'the chosen kind'
        : filter.field === 'contact_for'
          ? 'the chosen organisation'
          : filter.value);
  return `${fieldLabels[filter.field]} ${operatorLabels[filter.operator]} ${value}`;
}

function Members({ segmentId, canChange }: { segmentId: string; canChange: boolean }) {
  const paged = usePaged(loadSegmentMembers, segmentId);
  return (
    <PagedTable
      paged={paged}
      label="Loading members"
      caption="Members of this segment"
      columns={columns}
      rowKey={(member) => member.partyId}
      empty={
        <EmptyState title="No records match this segment">
          <p>
            {canChange
              ? 'Change the filters, or check back after records are added.'
              : 'Check back after records are added.'}
          </p>
        </EmptyState>
      }
    />
  );
}

function ArchiveDialog({
  segment,
  onClose,
  onDone,
}: {
  segment: Segment;
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useSubmit([], async () => {
    await stopSegment(segment.id);
    onDone();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Archive segment"
      description="It moves to the end of the segments, and can no longer be changed or chosen for a mailing. There is no way to bring it back. No record is changed."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form="archive-form"
            variant="primary"
            aria-disabled={form.pending || undefined}
          >
            Archive segment
          </Button>
        </>
      }
    >
      <form id="archive-form" noValidate onSubmit={form.onSubmit}>
        <ErrorSummary key={form.attempt} errors={form.errors} />
      </form>
    </Dialog>
  );
}

const saidWords = {
  saved: ['Segment saved', 'The members below match its filters as they are now.'],
  archived: ['Segment archived', 'It can still be opened, and no longer changed.'],
} as const;

const NOTHING_SENT =
  'The members are worked out each time you open this page. CRM sends nothing to a segment; a mailing can go to one, and only to people who agreed.';

const listNames = async (): Promise<Choice> =>
  (await loadLists(null)).items.map(({ id, name }) => ({ value: id, label: name }));

const noNames = (): Promise<Choice> => Promise.resolve([]);

function SegmentView() {
  const segmentId = useParam('segmentId');
  const canManage = useCan('crm.segments.manage');
  const { state, retry } = useLoad(loadSegment, segmentId);
  const [doing, setDoing] = useState<'change' | 'archive' | null>(null);
  const [said, setSaid] = useState<keyof typeof saidWords | null>(null);
  const uses = (wanted: SegmentField) =>
    state.status === 'ready' &&
    Object.values(state.value.filters).some(({ field }) => field === wanted);
  const own = ownFieldChoices(useOwnFields(uses('own_field')));
  const lists = useLoad(uses('list') ? listNames : noNames, null);
  const named = [
    ...useRelationshipKindChoices(uses('relationship')),
    ...(lists.state.status === 'ready' ? lists.state.value : []),
  ];

  const start = (what: 'change' | 'archive') => () => {
    setSaid(null);
    setDoing(what);
  };
  const stop = () => {
    setDoing(null);
  };
  const done = (what: keyof typeof saidWords) => () => {
    setDoing(null);
    setSaid(what);
    retry();
  };

  return (
    <WhenLoaded state={state} label="Loading the segment" retry={retry}>
      {(segment) => {
        const canChange = canManage && segment.archivedAt === null;
        return (
          <div className="flex flex-col gap-stack">
            <PageHeader
              title={segment.name}
              eyebrow={segment.archivedAt === null ? undefined : <Tag tone="neutral">Archived</Tag>}
              description={[
                segment.description,
                `Version ${String(segment.version)}.`,
                NOTHING_SENT,
              ]
                .filter(Boolean)
                .join(' ')}
              breadcrumbs={[{ label: 'Segments', to: SEGMENTS_PATH }, { label: segment.name }]}
              actions={
                canChange && doing !== 'change' ? (
                  <>
                    <Button onClick={start('archive')}>Archive segment</Button>
                    <Button variant="primary" onClick={start('change')}>
                      Change segment
                    </Button>
                  </>
                ) : undefined
              }
            />
            {said !== null && <Outcome title={saidWords[said][0]}>{saidWords[said][1]}</Outcome>}
            {doing === 'change' ? (
              <SegmentBuilder segment={segment} onSaved={done('saved')} onCancel={stop} />
            ) : (
              <Panel title="Filters">
                <ul className="list-disc pl-5">
                  {Object.entries(segment.filters).map(([id, filter]) => (
                    <li key={id}>{filterWords(filter, own, named)}</li>
                  ))}
                </ul>
              </Panel>
            )}
            <Members segmentId={segmentId} canChange={canChange} />
            {doing === 'archive' && (
              <ArchiveDialog segment={segment} onClose={stop} onDone={done('archived')} />
            )}
          </div>
        );
      }}
    </WhenLoaded>
  );
}

/** One segment: its filters in words and who matches now. */
export default function SegmentPage() {
  return (
    <Needs permission="crm.records.read">
      <SegmentView />
    </Needs>
  );
}
