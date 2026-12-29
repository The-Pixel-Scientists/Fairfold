// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Link,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useLoad,
  usePaperColours,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { letterStatusLabels, letterWayLabels } from '../contracts/index.ts';
import type { Letter } from '../contracts/index.ts';
import { loadLetter } from './loaders.ts';
import { FundraisingScreen, SupporterLink, useParam } from './parts.tsx';
import { FUNDRAISING_PATH, giftPath, LETTERS_PATH, THANKS_PATH, withQuery } from './paths.ts';
import { LetterSheet } from './thanks/LetterSheet.tsx';
import { formatDate, isOnRecord, letterTones, money, personName, supporterWords } from './words.ts';

function LetterRecord({ letter }: { letter: Letter }) {
  usePaperColours();
  const what = letter.receipt ? 'Receipt' : 'Thank-you';
  const title = `${what} to ${supporterWords(letter.donor)}`;
  useRecordTitle(title);
  const { subject, body, status } = letter;
  const kept = subject !== null && body !== null;
  return (
    <>
      <div className="flex flex-col gap-stack print:hidden">
        <PageHeader
          title={title}
          breadcrumbs={[
            { label: 'Fundraising', to: FUNDRAISING_PATH },
            { label: 'Thank-yous sent', to: LETTERS_PATH },
            { label: title },
          ]}
          actions={
            kept && (
              <Button
                onClick={() => {
                  window.print();
                }}
              >
                Print or save as PDF
              </Button>
            )
          }
        />
        {(status === 'failed' || status === 'skipped') && (
          <Notice tone="warning" title="This did not go">
            {status === 'failed'
              ? 'It was not sent, or their mail server would not take it. Check the address in CRM.'
              : 'They cannot be written to by email.'}{' '}
            {!letter.receipt && isOnRecord(letter.donor) && (
              <Link to={withQuery(THANKS_PATH, { donor: letter.donor.id })}>Thank them again</Link>
            )}
          </Notice>
        )}
        <Panel title={letter.receipt ? 'About this receipt' : 'About this thank-you'}>
          <SummaryList
            items={[
              { term: 'To', value: <SupporterLink supporter={letter.donor} /> },
              ...(letter.person === null ? [] : [{ term: 'Written to', value: letter.person }]),
              { term: 'How', value: letterWayLabels[letter.way] },
              {
                term: 'State',
                value: <Tag tone={letterTones[status]}>{letterStatusLabels[status]}</Tag>,
              },
              { term: 'On', value: formatDate(letter.sentOn) },
              {
                term: letter.receipt ? 'Payment recorded by' : 'By',
                value: personName(letter.by),
              },
              {
                term: letter.receipt ? 'The gift' : 'Gifts it thanks for',
                value: (
                  <ul className="flex flex-col gap-1">
                    {letter.thankedFor.map((gift) => (
                      <li key={gift.id}>
                        <Link to={giftPath(gift.id)}>
                          {money(gift.amountMinor, gift.currency)} on {formatDate(gift.receivedOn)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ),
              },
            ]}
          />
        </Panel>
      </div>
      {kept ? (
        <LetterSheet
          to={letter.person ?? supporterWords(letter.donor)}
          subject={subject}
          body={body}
        />
      ) : (
        <p className="text-body text-muted">
          {letter.way === 'noted'
            ? 'They were thanked outside Fairfold, so there is no letter here.'
            : 'The letter was removed when what is held about them was erased.'}
        </p>
      )}
    </>
  );
}

/** One thank-you, as it was written. */
export default function LetterPage() {
  const letterId = useParam('letterId');
  const { state, retry } = useLoad(loadLetter, letterId);
  return (
    <FundraisingScreen title="Thank-you">
      <WhenLoaded state={state} label="Loading this thank-you" retry={retry}>
        {(letter) => <LetterRecord key={letter.id} letter={letter} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
