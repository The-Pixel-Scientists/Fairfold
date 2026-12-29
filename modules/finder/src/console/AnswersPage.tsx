// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  FormField,
  Link,
  PageHeader,
  Select,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { answerShows } from '../contracts/index.ts';
import type { AnswerSummary } from '../contracts/index.ts';
import { AnswerDialog } from './AnswerDialog.tsx';
import { options } from './Fields.tsx';
import { Find } from './Find.tsx';
import { answerChoices, loadAnswers, loadTopics } from './loaders.ts';
import { Gate, More, None } from './Page.tsx';
import { answerPath, FINDER_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useListChoices } from './useListChoices.ts';
import { usePages } from './usePages.ts';
import { count, formatDay, number } from './words.ts';

const showWords = {
  current: 'In use',
  review: 'Due to be read again',
  archived: 'No longer in use',
} as const satisfies Record<(typeof answerShows)[number], string>;

const columns: readonly Column<AnswerSummary>[] = [
  {
    key: 'title',
    header: 'Answer',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={answerPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  {
    key: 'topic',
    header: 'Topic',
    cell: (row) => row.topic?.name ?? <None words="No topic" />,
  },
  { key: 'words', header: 'Words', align: 'end', cell: (row) => number(row.words) },
  {
    key: 'used',
    header: 'Used in',
    cell: (row) => (row.usedIn === 0 ? <None words="No bid yet" /> : count(row.usedIn, 'bid')),
  },
  { key: 'written', header: 'Written', cell: (row) => formatDay(row.writtenAt) },
  {
    key: 'review',
    header: 'Read again',
    cell: (row) =>
      row.archived ? (
        <Tag>No longer in use</Tag>
      ) : row.reviewOn === null ? (
        <None words="No date" />
      ) : row.reviewDue ? (
        <Tag tone="warning">{`Due since ${formatDay(row.reviewOn)}`}</Tag>
      ) : (
        formatDay(row.reviewOn)
      ),
  },
];

function Page() {
  const manage = useCan('finder.bids.manage');
  const navigate = useNavigate();
  const { choices, key, change } = useListChoices(answerChoices);
  const { state, items, more, retry } = usePages(loadAnswers, key);
  const { state: topics } = useLoad(loadTopics);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Kept answers"
        description="Answers worth using again, so nobody writes the safeguarding one for the ninth time."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Kept answers' }]}
        actions={
          manage && (
            <Button
              variant="primary"
              onClick={() => {
                setAdding(true);
              }}
            >
              Keep an answer
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Find
        label="Search kept answers"
        hint="By title or anything the answer says."
        onFind={(search) => {
          change({ search });
        }}
      />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <FormField id="topic" label="Topic">
          <Select
            value={choices.topic ?? ''}
            onChange={(event) => {
              change({ topic: event.currentTarget.value });
            }}
          >
            <option value="">Any topic</option>
            {options(topics.status === 'ready' ? topics.value : [])}
          </Select>
        </FormField>
        <FormField id="show" label="Show">
          <Select
            value={choices.show ?? 'current'}
            onChange={(event) => {
              const { value } = event.currentTarget;
              change({ show: answerShows.find((each) => each === value) });
            }}
          >
            {answerShows.map((value) => (
              <option key={value} value={value}>
                {showWords[value]}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <WhenLoaded state={state} label="Loading kept answers" retry={retry}>
        {({ total }) => (
          <>
            <p role="status" className="text-body text-muted">
              {count(total, 'answer')}
              {choices.search === undefined ? '' : ` matching “${choices.search}”`}
            </p>
            <DataTable
              caption="Kept answers that match"
              captionHidden
              columns={columns}
              rows={items}
              rowKey={(row) => row.id}
              empty="No kept answers match."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
          </>
        )}
      </WhenLoaded>
      {adding && (
        <AnswerDialog
          onClose={() => {
            setAdding(false);
          }}
          onSaved={({ id }) => {
            navigate(answerPath(id));
          }}
        />
      )}
    </>
  );
}

export default function AnswersPage() {
  return (
    <Gate permission="finder.bids.read" title="Kept answers">
      <Page />
    </Gate>
  );
}
