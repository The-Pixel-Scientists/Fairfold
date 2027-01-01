// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's whole profile, part by part, each changed where it
// stands: its details, its people, its yearly figures, evidence of its bank
// account and whatever else it wants to keep.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  LongText,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import {
  getProfileHistory,
  removeBankEvidence,
  removeExtraDetail,
  removeProfilePerson,
  removeProfileYear,
} from '../contracts/index.ts';
import type {
  BankEvidence,
  ExtraDetail,
  OrganisationProfile,
  ProfilePerson,
  ProfileYear,
} from '../contracts/index.ts';
import { BankDialog, ExtraDialog, PersonDialog, YearDialog } from './ProfileDialogs.tsx';
import { FiguresTable } from './Figures.tsx';
import { loadProfile } from './loaders.ts';
import { ConfirmDialog, Gate, LinkButton, None, RowButton, Said } from './Page.tsx';
import { documentPath, EDIT_PROFILE_PATH, PASSPORT_PATH } from './paths.ts';
import { ContactList, DetailsList, PersonTags } from './SharedParts.tsx';
import { SectionNav } from './SectionNav.tsx';
import { formatDay, sectionWords } from './words.ts';

type Editing =
  | { part: 'person'; person?: ProfilePerson }
  | { part: 'year'; year?: ProfileYear }
  | { part: 'bank'; account?: BankEvidence }
  | { part: 'extra'; detail?: ExtraDetail }
  | {
      part: 'remove';
      title: string;
      description: string;
      done: string;
      act: () => Promise<undefined>;
    };

const personName = ({ name }: ProfilePerson) => name ?? 'Name erased';

function History({ profileId }: { profileId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getProfileHistory, { params: { profileId }, query }),
    [profileId],
  );
  return <RecordHistory load={load} what="these details" />;
}

function Profile({
  profile,
  onSaved,
}: {
  profile: OrganisationProfile;
  onSaved: (words: string) => void;
}) {
  const manage = useCan('passport.profile.manage');
  const [editing, setEditing] = useState<Editing | null>(null);
  const { details, people, years, bankAccounts, extraDetails, documents } = profile;
  if (details === null) {
    return (
      <EmptyState
        title="There is no profile yet"
        action={<LinkButton to={PASSPORT_PATH}>Go to the overview</LinkButton>}
      >
        <p>Start it from the overview. It takes your organisation&apos;s name.</p>
      </EmptyState>
    );
  }

  const close = () => {
    setEditing(null);
  };
  const saved = (words: string) => {
    close();
    onSaved(words);
  };
  // The history is read again once any part of the profile has changed.
  const changed = [details, ...people, ...years, ...bankAccounts, ...extraDetails]
    .map(({ updatedAt }) => updatedAt)
    .join();
  const titles = new Map(documents.map(({ id, title }) => [id, title]));
  const evidence = (documentId: string | null) =>
    documentId === null ? (
      <None words="No document" />
    ) : (
      <Link to={documentPath(documentId)}>{titles.get(documentId) ?? 'Document'}</Link>
    );

  const peopleColumns: readonly Column<ProfilePerson>[] = [
    {
      key: 'name',
      header: 'Name',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-32 whitespace-normal">
          {row.name ?? <None words="Name erased" />}
          {row.endedOn !== null && (
            <span className="block text-sm font-normal text-muted">
              Until {formatDay(row.endedOn)}
            </span>
          )}
        </span>
      ),
    },
    { key: 'role', header: 'Role', cell: (row) => row.role },
    { key: 'also', header: 'Also', cell: (row) => <PersonTags person={row} /> },
    {
      key: 'since',
      header: 'Since',
      cell: (row) =>
        row.startedOn === null ? <None words="Not given" /> : formatDay(row.startedOn),
    },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: ProfilePerson) => (
              <span className="flex gap-2">
                <RowButton
                  about={personName(row)}
                  onClick={() => {
                    setEditing({ part: 'person', person: row });
                  }}
                >
                  Edit
                </RowButton>
                <RowButton
                  variant="dangerOutline"
                  about={personName(row)}
                  onClick={() => {
                    setEditing({
                      part: 'remove',
                      title: `Take ${personName(row)} out of the profile?`,
                      description:
                        'Do this only for somebody added by mistake. For somebody who has left, edit them and give the day they left, so the profile remembers.',
                      done: 'Taken out of the profile.',
                      act: () => call(removeProfilePerson, { params: { entryId: row.id } }),
                    });
                  }}
                >
                  Remove
                </RowButton>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <Panel
        title={sectionWords.details}
        actions={manage && <LinkButton to={EDIT_PROFILE_PATH}>Edit details</LinkButton>}
      >
        <DetailsList name={details.name} details={details} />
      </Panel>
      <Panel title={sectionWords.contact}>
        <ContactList contact={details} />
      </Panel>
      <Panel
        title={sectionWords.people}
        actions={
          manage && (
            <Button
              onClick={() => {
                setEditing({ part: 'person' });
              }}
            >
              Add a person
            </Button>
          )
        }
      >
        <DataTable
          caption="People in the profile"
          captionHidden
          columns={peopleColumns}
          rows={people}
          rowKey={(row) => row.id}
          empty="Nobody yet. Add your trustees, and whoever a funder should talk to."
        />
      </Panel>
      <Panel
        title={sectionWords.figures}
        actions={
          manage && (
            <Button
              onClick={() => {
                setEditing({ part: 'year' });
              }}
            >
              Add a year
            </Button>
          )
        }
      >
        {years.length === 0 ? (
          <p className="text-body text-muted">
            None yet. A share holds the last 3 years, so start with those.
          </p>
        ) : (
          <FiguresTable
            years={years}
            {...(manage && {
              actions: (row: ProfileYear) => (
                <span className="flex gap-2">
                  <RowButton
                    about={`the year to ${formatDay(row.endedOn)}`}
                    onClick={() => {
                      setEditing({ part: 'year', year: row });
                    }}
                  >
                    Edit
                  </RowButton>
                  <RowButton
                    variant="dangerOutline"
                    about={`the year to ${formatDay(row.endedOn)}`}
                    onClick={() => {
                      setEditing({
                        part: 'remove',
                        title: `Remove the year to ${formatDay(row.endedOn)}?`,
                        description:
                          'Its figures go from the profile. What you have already shared does not change.',
                        done: 'Year removed.',
                        act: () => call(removeProfileYear, { params: { yearId: row.id } }),
                      });
                    }}
                  >
                    Remove
                  </RowButton>
                </span>
              ),
            })}
          />
        )}
      </Panel>
      <Panel
        title={sectionWords.bank}
        actions={
          manage && (
            <Button
              onClick={() => {
                setEditing({ part: 'bank' });
              }}
            >
              Add an account
            </Button>
          )
        }
      >
        <p className="max-w-prose text-sm text-muted">
          Enough for a funder to see the account is yours. The sort code and full number are never
          kept here: a funder that pays you asks for them itself.
        </p>
        {bankAccounts.length > 0 && (
          <SummaryList
            items={bankAccounts.map((account) => ({
              term: account.bankName,
              value: (
                <>
                  <span className="block">
                    {account.accountName}, ending {account.lastFour}
                  </span>
                  <span className="block text-sm text-muted">
                    {account.documentId === null
                      ? 'No document to back it up yet'
                      : evidence(account.documentId)}
                  </span>
                </>
              ),
              action: manage && (
                <span className="flex gap-2">
                  <RowButton
                    about={`${account.bankName}, ending ${account.lastFour}`}
                    onClick={() => {
                      setEditing({ part: 'bank', account });
                    }}
                  >
                    Edit
                  </RowButton>
                  <RowButton
                    variant="dangerOutline"
                    about={`${account.bankName}, ending ${account.lastFour}`}
                    onClick={() => {
                      setEditing({
                        part: 'remove',
                        title: `Remove the account ending ${account.lastFour}?`,
                        description:
                          'It goes from the profile. What you have already shared does not change.',
                        done: 'Account removed.',
                        act: () => call(removeBankEvidence, { params: { accountId: account.id } }),
                      });
                    }}
                  >
                    Remove
                  </RowButton>
                </span>
              ),
            }))}
          />
        )}
      </Panel>
      <Panel
        title="Extra details"
        actions={
          manage && (
            <Button
              onClick={() => {
                setEditing({ part: 'extra' });
              }}
            >
              Add a detail
            </Button>
          )
        }
      >
        {extraDetails.length === 0 ? (
          <p className="max-w-prose text-body text-muted">
            None yet. Keep any answer here that funders ask you for often, such as how you involve
            the people you help.
          </p>
        ) : (
          <SummaryList
            items={extraDetails.map((detail) => ({
              term: detail.label,
              value:
                detail.answer === null ? (
                  <None words="Not answered" />
                ) : (
                  <LongText label={detail.label}>{detail.answer}</LongText>
                ),
              action: manage && (
                <span className="flex gap-2">
                  <RowButton
                    about={detail.label}
                    onClick={() => {
                      setEditing({ part: 'extra', detail });
                    }}
                  >
                    Edit
                  </RowButton>
                  <RowButton
                    variant="dangerOutline"
                    about={detail.label}
                    onClick={() => {
                      setEditing({
                        part: 'remove',
                        title: `Remove ${detail.label}?`,
                        description:
                          'The detail and its answer go. What you have already shared does not change.',
                        done: 'Detail removed.',
                        act: () => call(removeExtraDetail, { params: { detailId: detail.id } }),
                      });
                    }}
                  >
                    Remove
                  </RowButton>
                </span>
              ),
            }))}
          />
        )}
      </Panel>
      <History key={changed} profileId={details.id} />
      {editing?.part === 'person' && (
        <PersonDialog
          {...(editing.person && { person: editing.person })}
          onClose={close}
          onSaved={saved}
        />
      )}
      {editing?.part === 'year' && (
        <YearDialog
          {...(editing.year && { year: editing.year })}
          currency={profile.currency}
          documents={documents}
          onClose={close}
          onSaved={saved}
        />
      )}
      {editing?.part === 'bank' && (
        <BankDialog
          {...(editing.account && { account: editing.account })}
          documents={documents}
          onClose={close}
          onSaved={saved}
        />
      )}
      {editing?.part === 'extra' && (
        <ExtraDialog
          {...(editing.detail && { detail: editing.detail })}
          onClose={close}
          onSaved={saved}
        />
      )}
      {editing?.part === 'remove' && (
        <ConfirmDialog
          title={editing.title}
          description={editing.description}
          submit="Remove"
          tone="danger"
          action={async () => {
            await editing.act();
            saved(editing.done);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadProfile);
  const [notice, setNotice] = useState('');
  return (
    <>
      <PageHeader
        title="Our profile"
        description="What you know about your own organisation, kept in one place. A funder sees only the parts you choose, once you approve them."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Our profile' },
        ]}
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading your profile" retry={retry}>
        {(profile) => (
          <Profile
            profile={profile}
            onSaved={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function ProfilePage() {
  return (
    <Gate permission="passport.profile.read" title="Our profile">
      <Page />
    </Gate>
  );
}
