// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  BulkActionBar,
  Button,
  DataTable,
  Link,
  LinkButton,
  None,
  Nothing,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useAction,
  useCan,
  useLoad,
  usePagedList,
  usePaperColours,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { thanksShowLabels, thanksShows } from '../contracts/index.ts';
import type { ToThank } from '../contracts/index.ts';
import { loadThanks, thankDonors } from './loaders.ts';
import { FundraisingScreen, FundraisingSections, SupporterLink } from './parts.tsx';
import { FUNDRAISING_PATH, giftPath, LETTERS_PATH, SETTINGS_PATH, THANKS_PATH } from './paths.ts';
import { giftsThanked, givenIn } from './thanks/letter.ts';
import { LetterSheet } from './thanks/LetterSheet.tsx';
import { Write } from './thanks/Write.tsx';
import type { Written } from './thanks/Write.tsx';
import { count, formatDate, money } from './words.ts';

const TITLE = 'Thank-yous';
const GIFTS_SHOWN = 3;

const columns: readonly Column<ToThank>[] = [
  {
    key: 'donor',
    header: 'Donor',
    rowHeader: true,
    cell: (row) => (
      <span className="flex min-w-44 flex-col items-start gap-1 wrap-anywhere whitespace-normal">
        <SupporterLink supporter={row.donor} />
        {row.late && <Tag tone="danger">Late</Tag>}
        {row.first && <Tag tone="info">First gift</Tag>}
      </span>
    ),
  },
  { key: 'given', header: 'Gave', align: 'end', cell: (row) => givenIn(row.gifts) },
  {
    key: 'gifts',
    header: 'Gifts to thank for',
    cell: (row) => (
      <ul className="flex min-w-52 flex-col gap-1 wrap-anywhere whitespace-normal">
        {row.gifts.slice(0, GIFTS_SHOWN).map((gift) => (
          <li key={gift.id}>
            <Link to={giftPath(gift.id)}>
              {money(gift.amountMinor, gift.currency)} on {formatDate(gift.receivedOn)}
            </Link>
            {gift.campaign !== null && (
              <span className="block text-sm text-muted">{gift.campaign}</span>
            )}
          </li>
        ))}
        {row.gifts.length > GIFTS_SHOWN && (
          <li className="text-sm text-muted">
            and {count(row.gifts.length - GIFTS_SHOWN, 'more', 'more')}
          </li>
        )}
      </ul>
    ),
  },
  {
    key: 'email',
    header: 'Email',
    cell: ({ people }) =>
      people.length === 0 ? (
        <None words="Cannot be emailed" />
      ) : people.length === 1 ? (
        'Yes'
      ) : (
        `Yes, ${count(people.length, 'person', 'people')}`
      ),
  },
];

/** The letters just recorded, laid out to print. */
function Print({ written, onDone }: { written: readonly Written[]; onDone: () => void }) {
  usePaperColours();
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Print these letters"
          description={`${count(written.length, 'letter')}, recorded as printed. Each is kept with its donor, so you can print it again.`}
          breadcrumbs={[{ label: TITLE, to: THANKS_PATH }, { label: 'Print these letters' }]}
          actions={
            <>
              <Button onClick={onDone}>Back to the list</Button>
              <Button
                variant="primary"
                onClick={() => {
                  window.print();
                }}
              >
                Print or save as PDF
              </Button>
            </>
          }
        />
      </div>
      {written.map(({ donorId, ...letter }, index) => (
        <LetterSheet key={donorId} {...letter} last={index === written.length - 1} />
      ))}
    </>
  );
}

type Step =
  | { at: 'list' }
  | { at: 'write'; way: 'email' | 'print'; chosen: readonly ToThank[] }
  | { at: 'print'; written: readonly Written[] };

/** Everyone who gave and has not been thanked, and the letters to thank them with. */
export default function ThanksPage() {
  const list = usePagedList();
  const [version, setVersion] = useState(0);
  const { state, retry } = useLoad(loadThanks, `${list.key}#${String(version)}`);
  const [step, setStep] = useState<Step>({ at: 'list' });
  // What is ticked belongs to the page of the list it was ticked on.
  const [ticked, setTicked] = useState<{ on: string; keys: ReadonlySet<string> }>({
    on: list.key,
    keys: new Set(),
  });
  const selected = ticked.on === list.key ? ticked.keys : new Set<string>();
  const select = (keys: ReadonlySet<string>) => {
    setTicked({ on: list.key, keys });
  };
  const action = useAction();
  const canThank = useCan('fundraising.gifts.manage');
  const canSet = useCan('fundraising.settings.manage');
  const again = () => {
    select(new Set());
    setVersion((now) => now + 1);
  };
  const toList = () => {
    setStep({ at: 'list' });
    window.scrollTo(0, 0);
  };

  if (step.at === 'print') {
    return (
      <FundraisingScreen title={TITLE}>
        <Print written={step.written} onDone={toList} />
      </FundraisingScreen>
    );
  }
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={
          step.at === 'list'
            ? TITLE
            : step.way === 'email'
              ? 'Email a thank-you'
              : 'Write letters to print'
        }
        description={
          step.at === 'list'
            ? 'Donors who have not been thanked yet, with the longest wait first. Money from a legacy is left out, so you can thank a family in your own way.'
            : 'Read each one before it goes, and change any you like.'
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          ...(step.at === 'list'
            ? [{ label: TITLE }]
            : [{ label: TITLE, to: THANKS_PATH }, { label: 'Write' }]),
        ]}
        actions={
          step.at === 'list' && (
            <>
              {canSet && <LinkButton to={SETTINGS_PATH}>Change the letters</LinkButton>}
              <LinkButton to={LETTERS_PATH}>See thank-yous sent</LinkButton>
            </>
          )
        }
      >
        {step.at === 'list' && <FundraisingSections />}
      </PageHeader>
      {action.said}
      <WhenLoaded state={state} label="Loading who to thank" retry={retry}>
        {({ list: found, settings }) => {
          if (step.at === 'write') {
            return (
              <Write
                way={step.way}
                chosen={step.chosen}
                templates={settings.letters}
                organisation={found.organisation}
                onCancel={toList}
                onDone={(written) => {
                  again();
                  window.scrollTo(0, 0);
                  if (step.way === 'print') {
                    setStep({ at: 'print', written });
                    return;
                  }
                  setStep({ at: 'list' });
                  action.say(
                    `${count(written.length, 'thank-you')} on the way. One that does not go comes back to this list.`,
                  );
                }}
              />
            );
          }
          const chosen = found.donors.filter(({ donor }) => selected.has(donor.id));
          const none = chosen.length === 0;
          const begin = (way: 'email' | 'print') => {
            if (none) return;
            setStep({ at: 'write', way, chosen });
            window.scrollTo(0, 0);
          };
          return (
            <Panel title="To thank">
              <PagedToolbar
                list={list}
                search="Donor"
                filters={[
                  {
                    name: 'show',
                    label: 'Show',
                    options: thanksShows.map((show) => ({
                      value: show,
                      label: thanksShowLabels[show],
                    })),
                  },
                ]}
                found={count(found.total, 'donor')}
              />
              {canThank && found.donors.length > 0 && (
                <BulkActionBar
                  count={chosen.length}
                  noun={{ one: 'donor', other: 'donors' }}
                  onClear={() => {
                    select(new Set());
                  }}
                >
                  <Button
                    variant="primary"
                    aria-disabled={none || undefined}
                    onClick={() => {
                      begin('email');
                    }}
                  >
                    Email them
                  </Button>
                  <Button
                    aria-disabled={none || undefined}
                    onClick={() => {
                      begin('print');
                    }}
                  >
                    Print letters
                  </Button>
                  <Button
                    aria-disabled={none || undefined}
                    onClick={() => {
                      if (none) return;
                      void action.run(
                        () =>
                          thankDonors(
                            {
                              way: 'noted',
                              templateKey: null,
                              letters: chosen.map((donor) => ({
                                donorId: donor.donor.id,
                                giftIds: giftsThanked(donor).map(({ id }) => id),
                                personId: null,
                                subject: null,
                                body: null,
                              })),
                            },
                            crypto.randomUUID(),
                          ),
                        ({ letters }) => {
                          again();
                          return `${count(letters, 'donor')} marked as thanked.`;
                        },
                      );
                    }}
                  >
                    I thanked them already
                  </Button>
                </BulkActionBar>
              )}
              <DataTable
                caption="Donors to thank, the longest wait first"
                captionHidden
                columns={columns}
                rows={found.donors}
                rowKey={({ donor }) => donor.id}
                {...(canThank
                  ? {
                      selection: {
                        selected,
                        onSelectedChange: select,
                        label: ({ donor }: ToThank) => `Choose ${donor.name}`,
                      },
                    }
                  : {})}
                empty={<Nothing>Nobody is waiting for a thank-you here.</Nothing>}
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of donors"
              />
            </Panel>
          );
        }}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
