// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  LongText,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { getFundHistory } from '../contracts/index.ts';
import type { FitCheck, Fund } from '../contracts/index.ts';
import { FitCheckDialog } from './FitCheckDialog.tsx';
import { FundDialog } from './FundDialog.tsx';
import { loadFund } from './loaders.ts';
import { Gate, LinkButton, None, Said, useParam } from './Page.tsx';
import { BidTable } from './parts.tsx';
import { FINDER_PATH, funderPath, FUNDS_PATH, NEW_BID_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import {
  decisionWords,
  fitAnswerWords,
  formatDay,
  fundStateTones,
  fundStateWords,
  range,
  weightWords,
} from './words.ts';

const checkColumns: readonly Column<FitCheck['answers'][number]>[] = [
  {
    key: 'question',
    header: 'Question',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 whitespace-normal">{row.question}</span>
    ),
  },
  {
    key: 'answer',
    header: 'Answer',
    cell: (row) =>
      row.must && row.answer === 'no' ? (
        <Tag tone="danger">No, and it must be</Tag>
      ) : (
        fitAnswerWords[row.answer]
      ),
  },
  { key: 'weight', header: 'Counts', cell: (row) => weightWords[row.weight - 1] },
  {
    key: 'note',
    header: 'Why',
    cell: (row) =>
      row.note === null ? (
        <None words="Not said" />
      ) : (
        <span className="block max-w-96 whitespace-normal">{row.note}</span>
      ),
  },
];

const resultOf = ({ ruledOut, score }: FitCheck) =>
  ruledOut ? 'Ruled out' : score === null ? 'No score yet' : `Fits ${String(score)} out of 100`;

function Checks({ fund, onCheck }: { fund: Fund; onCheck: (() => void) | null }) {
  const [newest, ...older] = fund.checks;
  return (
    <Panel
      title="Does it fit?"
      actions={
        onCheck !== null && (
          <Button onClick={onCheck}>
            {newest === undefined ? 'Check the fit' : 'Check again'}
          </Button>
        )
      }
    >
      {newest === undefined ? (
        <p className="max-w-prose text-body text-muted">
          Nobody has checked. A check asks your own questions about the fund, adds the answers up,
          and records what you decided.
        </p>
      ) : (
        <>
          <SummaryList
            items={[
              { term: 'What to do', value: decisionWords[newest.decision] },
              { term: 'Score', value: resultOf(newest) },
              {
                term: 'Checked',
                value: `${formatDay(newest.at)}, by ${newest.by ?? 'a former member'}`,
              },
              ...(newest.note === null
                ? []
                : [{ term: 'Note', value: <LongText label="the note">{newest.note}</LongText> }]),
            ]}
          />
          <DataTable
            caption="Answers in the newest check"
            captionHidden
            columns={checkColumns}
            rows={newest.answers}
            rowKey={(row) => row.questionId}
          />
        </>
      )}
      {older.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-base font-semibold text-ink">Earlier checks</h3>
          <ul role="list" className="flex flex-col gap-1 text-body text-ink">
            {older.map((check) => (
              <li key={check.id}>
                {formatDay(check.at)}: {decisionWords[check.decision].toLowerCase()},{' '}
                {resultOf(check).toLowerCase()} ({check.by ?? 'a former member'})
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function FundView({
  fund,
  onChanged,
}: {
  fund: Fund;
  onChanged: (fund: Fund, words: string) => void;
}) {
  useRecordTitle(fund.name);
  const manage = useCan('finder.bids.manage');
  const [open, setOpen] = useState<'edit' | 'check' | null>(null);
  const [changes, setChanges] = useState(0);
  const history = useCallback(
    (query: RecordHistoryQuery) => call(getFundHistory, { params: { fundId: fund.id }, query }),
    [fund.id],
  );
  const close = () => {
    setOpen(null);
  };
  const saved = (words: string) => (after: Fund) => {
    close();
    setChanges((before) => before + 1);
    onChanged(after, words);
  };
  const day = (on: string | null, none: string) => (on === null ? none : formatDay(on));
  return (
    <>
      <PageHeader
        title={fund.name}
        eyebrow={
          fund.archived ? (
            <Tag>No longer followed</Tag>
          ) : (
            <Tag tone={fundStateTones[fund.state]}>{fundStateWords[fund.state]}</Tag>
          )
        }
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Funds', to: FUNDS_PATH },
          { label: fund.name },
        ]}
        actions={
          manage && (
            <>
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Change
              </Button>
              {!fund.archived && (
                <LinkButton to={withChoices(NEW_BID_PATH, { fund: fund.id })} variant="primary">
                  Start a bid
                </LinkButton>
              )}
            </>
          )
        }
      />
      <SectionNav />
      <Panel title="About it">
        <SummaryList
          items={[
            {
              term: 'Funder',
              value: <Link to={funderPath(fund.funder.id)}>{fund.funder.name}</Link>,
            },
            {
              term: 'What it pays for',
              value:
                fund.about === null ? (
                  'Not said'
                ) : (
                  <LongText label="what it pays for">{fund.about}</LongText>
                ),
            },
            { term: 'Gives', value: range(fund) ?? 'Not said' },
            { term: 'Opens', value: day(fund.opensOn, 'No date') },
            { term: 'Closes', value: day(fund.closesOn, 'Takes bids all year') },
            { term: 'Decides', value: day(fund.decisionOn, 'No date') },
            ...(fund.link === null
              ? []
              : [
                  {
                    term: 'Read more',
                    value: (
                      <a
                        className="break-all underline underline-offset-4"
                        href={fund.link}
                        rel="noreferrer noopener"
                      >
                        {fund.link}
                      </a>
                    ),
                  },
                ]),
          ]}
        />
      </Panel>
      <Checks
        fund={fund}
        onCheck={
          manage
            ? () => {
                setOpen('check');
              }
            : null
        }
      />
      <Panel title="Bids to it">
        <BidTable
          caption="Every bid to this fund"
          bids={fund.bids}
          withFunder={false}
          empty="None yet."
        />
      </Panel>
      <RecordHistory key={changes} load={history} what="this fund" />
      {open === 'edit' && (
        <FundDialog
          fund={fund}
          currency={fund.currency}
          onClose={close}
          onSaved={saved('Fund saved.')}
        />
      )}
      {open === 'check' && (
        <FitCheckDialog fund={fund} onClose={close} onSaved={saved('Check saved.')} />
      )}
    </>
  );
}

function Held({ first }: { first: Fund }) {
  const [fund, setFund] = useState(first);
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <FundView
        fund={fund}
        onChanged={(after, words) => {
          setFund(after);
          setNotice(words);
        }}
      />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadFund, useParam('fundId'));
  return (
    <WhenLoaded state={state} label="Loading the fund" retry={retry}>
      {(fund) => <Held key={fund.id} first={fund} />}
    </WhenLoaded>
  );
}

export default function FundPage() {
  return (
    <Gate permission="finder.bids.read" title="Fund">
      <Page />
    </Gate>
  );
}
