// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Answer } from '../contracts/index.ts';
import { AnswerDialog } from './AnswerDialog.tsx';
import { loadAnswer } from './loaders.ts';
import { Gate, Said, useParam } from './Page.tsx';
import { ANSWERS_PATH, bidPath, FINDER_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, formatDay } from './words.ts';

function AnswerView({ answer, onChange }: { answer: Answer; onChange: () => void }) {
  useRecordTitle(answer.title);
  const manage = useCan('finder.bids.manage');
  const [now, ...before] = answer.versions;
  return (
    <>
      <PageHeader
        title={answer.title}
        eyebrow={
          answer.archived ? (
            <Tag>No longer in use</Tag>
          ) : (
            <Tag tone={answer.reviewDue ? 'warning' : 'neutral'}>
              {answer.reviewDue ? 'Due to be read again' : (answer.topic?.name ?? 'No topic')}
            </Tag>
          )
        }
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Kept answers', to: ANSWERS_PATH },
          { label: answer.title },
        ]}
        actions={
          manage && (
            <Button variant="primary" onClick={onChange}>
              Change
            </Button>
          )
        }
      />
      <SectionNav />
      {answer.reviewDue && !answer.archived && (
        <Notice tone="warning" title="Read this again before you use it">
          Somebody asked for it to be checked by{' '}
          {answer.reviewOn === null ? 'now' : formatDay(answer.reviewOn)}. Change it, or set a later
          date if it still holds.
        </Notice>
      )}
      <Panel title="What it says">
        <p className="max-w-prose text-body whitespace-pre-line text-ink">{now?.body}</p>
        <p className="text-sm text-muted">
          {count(answer.words, 'word')}
          {now !== undefined &&
            `. Version ${String(now.number)}, ${formatDay(now.at)}, by ${now.by ?? 'a former member'}`}
        </p>
      </Panel>
      <div className="grid items-start gap-stack xl:grid-cols-2">
        <Panel title="About it">
          <SummaryList
            items={[
              { term: 'Topic', value: answer.topic?.name ?? 'None' },
              {
                term: 'Read it again on',
                value: answer.reviewOn === null ? 'No date' : formatDay(answer.reviewOn),
              },
            ]}
          />
        </Panel>
        <Panel title="Bids that started from it">
          {answer.bids.length === 0 ? (
            <p className="text-body text-muted">None yet.</p>
          ) : (
            <ul role="list" className="flex flex-col gap-2 text-body text-ink">
              {answer.bids.map(({ id, name, version }) => (
                <li key={id}>
                  <Link to={bidPath(id)}>{name}</Link>, from version {String(version)}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {before.length > 0 && (
        <Panel title="Earlier versions">
          <ul role="list" className="flex flex-col divide-y divide-divider">
            {before.map((version) => (
              <li key={version.id} className="flex flex-col gap-1 py-3 first:pt-0">
                <p className="text-sm text-muted">
                  Version {String(version.number)}, {formatDay(version.at)}, by{' '}
                  {version.by ?? 'a former member'}
                </p>
                <LongText label={`version ${String(version.number)}`}>{version.body}</LongText>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

function Held({ first }: { first: Answer }) {
  const [answer, setAnswer] = useState(first);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <AnswerView
        answer={answer}
        onChange={() => {
          setEditing(true);
        }}
      />
      {editing && (
        <AnswerDialog
          answer={answer}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={(after) => {
            setAnswer(after);
            setEditing(false);
            setNotice('Answer saved.');
          }}
        />
      )}
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadAnswer, useParam('answerId'));
  return (
    <WhenLoaded state={state} label="Loading the answer" retry={retry}>
      {(answer) => <Held key={answer.id} first={answer} />}
    </WhenLoaded>
  );
}

export default function AnswerPage() {
  return (
    <Gate permission="finder.bids.read" title="Kept answer">
      <Page />
    </Gate>
  );
}
