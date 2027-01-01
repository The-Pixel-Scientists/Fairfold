// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Checkbox,
  Link,
  LongText,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { PersonPicker } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import { addContact, finderMessages, removeContact, updateContact } from '../contracts/index.ts';
import type { Contact, Funder } from '../contracts/index.ts';
import { TextField } from './Fields.tsx';
import { FundDialog } from './FundDialog.tsx';
import { FunderDialog } from './FunderDialog.tsx';
import { loadFunderHistory } from './history.ts';
import { loadFunder } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, LinkButton, RowButton, Said, useParam } from './Page.tsx';
import { BidTable, FundTable, MissingRates } from './parts.tsx';
import {
  crmOrganisationPath,
  FINDER_PATH,
  FUNDERS_PATH,
  NEW_BID_PATH,
  openFunderPath,
  withChoices,
} from './paths.ts';
import { naming } from './problems.ts';
import { refuse } from './refuse.ts';
import { number, percent, shortMoney } from './words.ts';

/** `body.newPerson.email` is the box `email`; anything else is its own. */
const contactField = (field: string) =>
  field
    .replace(/^body\./, '')
    .split('.')
    .at(-1) ?? field;

function ContactDialog({
  funderId,
  contact,
  onClose,
  onSaved,
}: {
  funderId: string;
  contact: Contact | null;
  onClose: () => void;
  onSaved: (funder: Funder) => void;
}) {
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const search = useCan('party.records.read');
  const [adding, setAdding] = useState(!search);
  const [draft, setDraft] = useState({
    givenName: '',
    familyName: '',
    email: '',
    role: contact?.role ?? '',
    isMain: contact?.isMain ?? false,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(contact);
  const form = useSubmit(
    ['personId', 'givenName', 'familyName', 'email', 'role'],
    naming(contactField, async () => {
      const { role, isMain, ...newPerson } = draft;
      if (contact !== null) {
        onSaved(
          await opened((options) =>
            call(
              updateContact,
              { params: { funderId, contactId: contact.id }, body: { role, isMain } },
              options,
            ),
          ),
        );
        return;
      }
      if (!adding && person === null) {
        return refuse([{ field: 'body.personId', message: finderMessages.person }]);
      }
      onSaved(
        await call(addContact, {
          params: { funderId },
          body: {
            personId: adding ? null : (person?.id ?? null),
            newPerson: adding ? newPerson : null,
            role,
            isMain,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={contact === null ? 'Add a contact' : `Change ${contact.name ?? 'this contact'}`}
      submit="Save contact"
      form={form}
      onClose={onClose}
    >
      {contact === null &&
        (adding ? (
          <>
            <p className="max-w-prose text-body text-muted">
              Their name and address go in your organisation&rsquo;s shared record of people.
              {!search && ' You need a role that can view that record to choose somebody from it.'}
            </p>
            <TextField
              id="givenName"
              label="First name"
              form={form}
              value={draft.givenName}
              onChange={(givenName) => {
                change({ givenName });
              }}
            />
            <TextField
              id="familyName"
              label="Last name"
              form={form}
              value={draft.familyName}
              onChange={(familyName) => {
                change({ familyName });
              }}
            />
            <TextField
              id="email"
              label="Email address"
              form={form}
              value={draft.email}
              onChange={(email) => {
                change({ email });
              }}
            />
          </>
        ) : person === null ? (
          <PersonPicker
            label="Person"
            hint="Search by name or email for somebody already on record."
            onPick={setPerson}
          />
        ) : (
          <p className="flex flex-wrap items-baseline gap-3 text-body text-ink" role="status">
            {person.label}
            <RowButton
              about="person"
              onClick={() => {
                setPerson(null);
              }}
            >
              Choose another
            </RowButton>
          </p>
        ))}
      {contact === null && search && (
        <Checkbox
          label="They are not on record yet"
          checked={adding}
          onCheckedChange={(value) => {
            setAdding(value);
            setPerson(null);
          }}
        />
      )}
      <TextField
        id="role"
        label="What they do there"
        hint="Such as Grants officer."
        form={form}
        value={draft.role}
        onChange={(role) => {
          change({ role });
        }}
      />
      <Checkbox
        label="The one to ask first"
        checked={draft.isMain}
        onCheckedChange={(isMain) => {
          change({ isMain });
        }}
      />
    </FormDialog>
  );
}

function Contacts({
  funder,
  onChanged,
}: {
  funder: Funder;
  onChanged: (funder: Funder, words: string) => void;
}) {
  const manage = useCan('finder.bids.manage');
  const [open, setOpen] = useState<{ kind: 'edit' | 'remove'; contact: Contact | null } | null>(
    null,
  );
  const close = () => {
    setOpen(null);
  };
  return (
    <Panel
      title="People there"
      actions={
        manage && (
          <Button
            onClick={() => {
              setOpen({ kind: 'edit', contact: null });
            }}
          >
            Add a contact
          </Button>
        )
      }
    >
      {funder.contacts.length === 0 ? (
        <p className="text-body text-muted">Nobody yet.</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider">
          {funder.contacts.map((contact) => {
            const name = contact.name ?? 'Somebody no longer on record';
            return (
              <li
                key={contact.id}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-body font-medium text-ink">
                    {name}
                    {contact.isMain && <Tag tone="info">Ask first</Tag>}
                  </p>
                  <p className="text-sm text-muted">{contact.role}</p>
                </div>
                {manage && (
                  <span className="flex gap-3">
                    <RowButton
                      about={name}
                      onClick={() => {
                        setOpen({ kind: 'edit', contact });
                      }}
                    >
                      Edit
                    </RowButton>
                    <RowButton
                      variant="dangerOutline"
                      about={name}
                      onClick={() => {
                        setOpen({ kind: 'remove', contact });
                      }}
                    >
                      Remove
                    </RowButton>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open?.kind === 'edit' && (
        <ContactDialog
          funderId={funder.id}
          contact={open.contact}
          onClose={close}
          onSaved={(after) => {
            close();
            onChanged(after, 'Contact saved.');
          }}
        />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this contact?"
          description="They stay in your organisation's record of people."
          submit="Remove contact"
          tone="danger"
          action={async () => {
            if (open.contact === null) return;
            await call(removeContact, {
              params: { funderId: funder.id, contactId: open.contact.id },
            });
            close();
            onChanged(await loadFunder(funder.id), 'Contact removed.');
          }}
          onClose={close}
        />
      )}
    </Panel>
  );
}

function FunderView({
  funder,
  onChanged,
}: {
  funder: Funder;
  onChanged: (funder: Funder, words: string) => void;
}) {
  useRecordTitle(funder.name);
  const manage = useCan('finder.bids.manage');
  const map = useCan('atlas.map.read');
  const crm = useCan('crm.records.read');
  const [open, setOpen] = useState<'edit' | 'fund' | null>(null);
  const [changes, setChanges] = useState(0);
  const history = useCallback(
    (query: RecordHistoryQuery) => loadFunderHistory(funder.id, query),
    [funder.id],
  );
  const changed = (after: Funder, words: string) => {
    setChanges((before) => before + 1);
    onChanged(after, words);
  };
  const close = () => {
    setOpen(null);
  };
  const { won, lost } = funder;
  return (
    <>
      <PageHeader
        title={funder.name}
        {...(funder.archived ? { eyebrow: <Tag>No longer followed</Tag> } : {})}
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Funders', to: FUNDERS_PATH },
          { label: funder.name },
        ]}
        actions={
          manage && (
            <>
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Change the funder
              </Button>
              {!funder.archived && (
                <LinkButton to={withChoices(NEW_BID_PATH, { funder: funder.id })} variant="primary">
                  Start a bid
                </LinkButton>
              )}
            </>
          )
        }
      />
      <MissingRates currencies={funder.missingRates} />
      <Stats
        label="How bids to them have gone"
        items={[
          { label: 'Open bids', value: number(funder.openBids) },
          {
            label: 'Win rate',
            value: percent(won + lost === 0 ? null : Math.round((100 * won) / (won + lost))),
            detail: `${number(won)} won, ${number(lost)} not successful`,
          },
          { label: 'Money won', value: shortMoney(funder.wonMinor, funder.currency) },
        ]}
      />
      <div className="grid items-start gap-stack xl:grid-cols-2">
        <Panel title="About them">
          <SummaryList
            items={[
              {
                term: 'Website',
                value:
                  funder.website === null ? (
                    'Not given'
                  ) : (
                    <a
                      className="break-all underline underline-offset-4"
                      href={funder.website}
                      rel="noreferrer noopener"
                    >
                      {funder.website}
                    </a>
                  ),
              },
              {
                term: 'What they are like',
                value:
                  funder.about === null ? (
                    'Not said'
                  ) : (
                    <LongText label="what they are like">{funder.about}</LongText>
                  ),
              },
              {
                term: 'Who keeps in touch',
                value:
                  funder.owner === null ? 'Nobody yet' : (funder.owner.name ?? 'A former member'),
              },
              ...(funder.organisation === null || !crm
                ? []
                : [
                    {
                      term: 'In CRM',
                      value: (
                        <Link to={crmOrganisationPath(funder.organisation.id)}>
                          {funder.organisation.name}
                        </Link>
                      ),
                    },
                  ]),
              ...(funder.openFunderId === null || !map
                ? []
                : [
                    {
                      term: 'In open data',
                      value: (
                        <Link to={openFunderPath(funder.openFunderId)}>
                          See what they have paid for
                        </Link>
                      ),
                    },
                  ]),
            ]}
          />
        </Panel>
        <Contacts funder={funder} onChanged={changed} />
      </div>
      <Panel
        title="Their funds"
        actions={
          manage && (
            <Button
              onClick={() => {
                setOpen('fund');
              }}
            >
              Add a fund
            </Button>
          )
        }
      >
        <FundTable
          caption="Every fund of theirs"
          funds={funder.funds}
          withFunder={false}
          empty="None yet. Add one to check whether it fits, and to see when it closes."
        />
      </Panel>
      <Panel title="Bids to them">
        <BidTable
          caption="Every bid to them"
          bids={funder.bids}
          withFunder={false}
          empty="None yet."
        />
      </Panel>
      <RecordHistory key={changes} load={history} what="this funder" />
      {open === 'edit' && (
        <FunderDialog
          funder={funder}
          onClose={close}
          onSaved={(after) => {
            close();
            changed(after, 'Funder saved.');
          }}
        />
      )}
      {open === 'fund' && (
        <FundDialog
          funderId={funder.id}
          currency={funder.currency}
          onClose={close}
          onSaved={() => {
            void loadFunder(funder.id).then((after) => {
              close();
              changed(after, 'Fund added.');
            });
          }}
        />
      )}
    </>
  );
}

function Held({ first }: { first: Funder }) {
  const [funder, setFunder] = useState(first);
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <FunderView
        funder={funder}
        onChanged={(after, words) => {
          setFunder(after);
          setNotice(words);
        }}
      />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadFunder, useParam('funderId'));
  return (
    <WhenLoaded state={state} label="Loading the funder" retry={retry}>
      {(funder) => <Held key={funder.id} first={funder} />}
    </WhenLoaded>
  );
}

export default function FunderPage() {
  return (
    <Gate permission="finder.bids.read" title="Funder">
      <Page />
    </Gate>
  );
}
