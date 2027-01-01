// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own copy of what an organisation shared. Nothing here
// changes when the organisation edits its profile. Reading it is recorded.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  DateInput,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { PersonField, useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { askAgain, linkReceivedPerson, passportMessages } from '../contracts/index.ts';
import type {
  EarlierCopy,
  ReceivedDocument,
  ReceivedPerson,
  ReceivedProfile,
} from '../contracts/index.ts';
import { changesSince, type Change } from './changes.ts';
import { loadReceived } from './loaders.ts';
import { OtherOrganisationNotice } from './OtherOrganisation.tsx';
import { FormDialog, Gate, LinkButton, None, RowButton, Said, useParam } from './Page.tsx';
import {
  applicationPath,
  crmOrganisationPath,
  crmPersonPath,
  PASSPORT_PATH,
  receivedFileHref,
  receivedPath,
  requestPath,
  REQUESTS_PATH,
} from './paths.ts';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';
import { SharedProfile } from './SharedProfile.tsx';
import { formatDay, sectionWords } from './words.ts';

const documentColumns = (receivedId: string): readonly Column<ReceivedDocument>[] => [
  {
    key: 'asked',
    header: 'You asked for',
    rowHeader: true,
    cell: (row) => <span className="block min-w-40 whitespace-normal">{row.asked.name}</span>,
  },
  {
    key: 'got',
    header: 'They sent',
    cell: (row) => (
      <span className="block max-w-96 min-w-40 wrap-anywhere whitespace-normal">
        {row.title === null ? (
          row.notHeld ? (
            'They do not have one'
          ) : (
            'Nothing'
          )
        ) : row.file === null ? (
          `${row.title} (the file is not here yet, or has been erased)`
        ) : (
          <a
            href={receivedFileHref(receivedId, row.id)}
            className="break-words text-link underline underline-offset-4"
          >
            {row.title}
          </a>
        )}
      </span>
    ),
  },
  {
    key: 'approved',
    header: 'Approved',
    cell: (row) =>
      row.approvedOn === null ? <None words="Not given" /> : formatDay(row.approvedOn),
  },
  {
    key: 'expires',
    header: 'Good until',
    cell: (row) =>
      row.expiresOn === null ? <None words="No last day" /> : formatDay(row.expiresOn),
  },
];

const changeColumns: readonly Column<Change>[] = [
  {
    key: 'what',
    header: 'What',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">{row.what}</span>
    ),
  },
  {
    key: 'before',
    header: 'It said',
    cell: (row) => (
      <span className="block max-w-96 min-w-40 wrap-anywhere whitespace-pre-line">
        {row.before}
      </span>
    ),
  },
  {
    key: 'now',
    header: 'It says now',
    cell: (row) => (
      <span className="block max-w-96 min-w-40 wrap-anywhere whitespace-pre-line">
        {row.now}
        {row.sameFile && (
          <span className="mt-1 block">
            <Tag tone="warning">Same file as before</Tag>
          </span>
        )}
      </span>
    ),
  },
];

/** What a second copy says differently from the first, so nobody has to lay the two side by side. */
function ChangedSince({ received, earlier }: { received: ReceivedProfile; earlier: EarlierCopy }) {
  const changes = changesSince(received, earlier);
  return (
    <Panel
      title={`Changed since the copy of ${formatDay(earlier.receivedAt)}`}
      actions={<LinkButton to={receivedPath(earlier.id)}>Read the earlier copy</LinkButton>}
    >
      <DataTable
        caption="What this copy says differently"
        captionHidden
        columns={changeColumns}
        rows={changes}
        rowKey={(row) => row.what}
        empty="Nothing that both copies cover has changed."
      />
    </Panel>
  );
}

function MatchDialog({
  receivedId,
  person,
  onClose,
  onDone,
}: {
  receivedId: string;
  person: ReceivedPerson;
  onClose: () => void;
  onDone: (words: string) => void;
}) {
  const [found, setFound] = useState<FoundPerson | null>(null);
  const undo = person.personId !== null;
  const opened = useOpened(person);
  const form = useSubmit(
    ['personId'],
    naming(topField, async () => {
      if (!undo && found === null) {
        refuse([{ field: 'personId', message: passportMessages.person }]);
      }
      await opened((options) =>
        call(
          linkReceivedPerson,
          {
            params: { receivedId, entryId: person.id },
            body: { personId: undo ? null : (found?.id ?? null) },
          },
          options,
        ),
      );
      onDone(undo ? 'Match undone.' : 'Matched.');
    }),
  );
  return (
    <FormDialog
      title={undo ? 'Undo this match?' : `Match ${person.name ?? 'this person'}`}
      description={
        undo
          ? 'Their name stays in this profile, and no longer points at anyone on record.'
          : 'Say which person on record this is, so what you know about them is one click away.'
      }
      submit={undo ? 'Undo match' : 'Save match'}
      form={form}
      onClose={onClose}
    >
      {!undo && (
        <PersonField person={found} onChange={setFound} error={form.errorFor('personId')} />
      )}
    </FormDialog>
  );
}

function AskAgainDialog({ received, onClose }: { received: ReceivedProfile; onClose: () => void }) {
  const navigate = useNavigate();
  const [purpose, setPurpose] = useState('');
  const [closesOn, setClosesOn] = useState<string | null>(null);
  const form = useSubmit(
    ['purpose', 'closesOn'],
    naming(topField, async () => {
      const { id } = await call(askAgain, {
        params: { receivedId: received.id },
        body: { purpose, closesOn },
      });
      navigate(requestPath(id));
    }),
  );
  return (
    <FormDialog
      title="Ask for a newer copy"
      description="This asks for the same things again. It goes straight to them without a code, and they still choose what to send. You keep this copy too."
      submit="Ask again"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="purpose"
        label="What it is for"
        hint="The organisation reads this, such as Year 2 review."
        error={form.errorFor('purpose')}
      >
        <Input
          value={purpose}
          autoComplete="off"
          onChange={(event) => {
            setPurpose(event.currentTarget.value);
          }}
        />
      </FormField>
      <DateInput
        legend="Last day to answer (optional)"
        id="closesOn"
        hint="Leave it empty for 14 days."
        error={form.errorFor('closesOn')}
        value={closesOn}
        onChange={setClosesOn}
      />
    </FormDialog>
  );
}

function Received({
  received,
  onDone,
}: {
  received: ReceivedProfile;
  onDone: (words: string) => void;
}) {
  const ask = useCan('passport.requests.manage');
  const crm = useCan('crm.records.read');
  const grants = useCan('grants.applications.read');
  const [matching, setMatching] = useState<ReceivedPerson | null>(null);
  const [asking, setAsking] = useState(false);
  const name = received.organisationName ?? received.content.name;
  const left = received.asked.filter((section) => !received.sections.includes(section));
  const match: Column<ReceivedPerson> = {
    key: 'match',
    header: 'On record here',
    cell: (row) => (
      <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {row.personId === null ? (
          !ask && <None words="Not matched" />
        ) : crm ? (
          <Link to={crmPersonPath(row.personId)}>
            See record <span className="sr-only">of {row.name}</span>
          </Link>
        ) : (
          'Matched'
        )}
        {ask && (
          <RowButton
            about={row.name ?? 'this person'}
            onClick={() => {
              setMatching(row);
            }}
          >
            {row.personId === null ? 'Match' : 'Undo match'}
          </RowButton>
        )}
      </span>
    ),
  };
  return (
    <>
      {received.otherOrganisation !== null && (
        <OtherOrganisationNotice other={received.otherOrganisation} />
      )}
      {received.newerId !== null && (
        <Notice
          title="There is a newer copy"
          action={<LinkButton to={receivedPath(received.newerId)}>Read the newer copy</LinkButton>}
        >
          This one stays as it was when they sent it.
        </Notice>
      )}
      <Panel
        title="About this copy"
        actions={
          ask &&
          received.newerId === null && (
            <Button
              onClick={() => {
                setAsking(true);
              }}
            >
              Ask for a newer copy
            </Button>
          )
        }
      >
        <SummaryList
          items={[
            {
              term: 'Organisation',
              value: crm ? (
                <Link to={crmOrganisationPath(received.organisationId)}>{name}</Link>
              ) : (
                name
              ),
            },
            { term: 'What it is for', value: received.purpose },
            { term: 'Received', value: formatDay(received.receivedAt) },
            {
              term: 'Request',
              value: <Link to={requestPath(received.requestId)}>See what you asked for</Link>,
            },
            ...(received.applicationId === null
              ? []
              : [
                  {
                    term: 'Application',
                    value: grants ? (
                      <Link to={applicationPath(received.applicationId)}>Open the application</Link>
                    ) : (
                      'Sent with an application'
                    ),
                  },
                ]),
            ...(left.length === 0
              ? []
              : [
                  {
                    term: 'They left out',
                    value: left.map((section) => sectionWords[section]).join('; '),
                  },
                ]),
          ]}
        />
      </Panel>
      {received.earlier !== null && <ChangedSince received={received} earlier={received.earlier} />}
      <SharedProfile
        content={received.content}
        people={received.people}
        sections={received.sections}
        personColumn={match}
      />
      {received.documents.length > 0 && (
        <Panel title="Documents">
          <DataTable
            caption="Documents they sent"
            captionHidden
            columns={documentColumns(received.id)}
            rows={received.documents}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {matching !== null && (
        <MatchDialog
          receivedId={received.id}
          person={matching}
          onClose={() => {
            setMatching(null);
          }}
          onDone={(words) => {
            setMatching(null);
            onDone(words);
          }}
        />
      )}
      {asking && (
        <AskAgainDialog
          received={received}
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </>
  );
}

function Page() {
  const receivedId = useParam('receivedId');
  const { state, retry } = useLoad(loadReceived, receivedId);
  const [notice, setNotice] = useState('');
  const title =
    state.status === 'ready'
      ? (state.value.organisationName ?? state.value.content.name)
      : 'Shared profile';
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Profiles we asked for', to: REQUESTS_PATH },
          { label: title },
        ]}
      />
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the profile" retry={retry}>
        {(received) => (
          <Received
            received={received}
            onDone={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function ReceivedPage() {
  return (
    <Gate permission="passport.received.read" title="Shared profile">
      <Page />
    </Gate>
  );
}
