// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Filing an email somebody drops onto a record or a grant (ADR 0110). It is
// read first, and shown with the records it seems to be about, so the member
// sees what will be kept and where before any of it is.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { CheckboxGroup, Link, useCan, useLoad, useSubmit } from '@pixel-scientists/ui';
import {
  DropEmail,
  EmailDialog,
  EmailInBrief,
  PersonPicker,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import type { EmailToRead, FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { EmailPreview, LoggedEmail } from '../../contracts/index.ts';
import { emailPath, fileEmail, matchWords, readEmail, roleWords } from './api.ts';
import type { Of } from './api.ts';

const both = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });
const PARTY = 'party:';
const GRANT = 'grant:';

/** The records ticked, and the one it was dropped on, as the API takes them. */
function recordsOf(values: readonly string[], of: Of) {
  const idsOf = (kind: string) =>
    values.filter((value) => value.startsWith(kind)).map((value) => value.slice(kind.length));
  return {
    parties: [...('party' in of ? [of.party] : []), ...idsOf(PARTY)],
    grants: [...('application' in of ? [of.application] : []), ...idsOf(GRANT)],
  };
}

/**
 * The organisations and grants the email may be about, less the one it was dropped on. Only what
 * goes with whoever it is with is ticked: the rest are there because somebody in it is theirs.
 */
function suggestionsIn(preview: EmailPreview, of: Of) {
  const parties = preview.parties
    .filter(({ id, kind }) => kind === 'organisation' && !('party' in of && of.party === id))
    .map(({ id, name, role, about }) => ({
      value: `${PARTY}${id}`,
      name,
      why: roleWords[role],
      suggested: about,
    }));
  const grants = preview.grants
    .filter(({ applicationId }) => !('application' in of && of.application === applicationId))
    .map(({ applicationId, label, matchedBy }) => ({
      value: `${GRANT}${applicationId}`,
      name: label,
      why: matchWords[matchedBy],
      // Dropped on one grant, it is unlikely to be about the only other one these people have.
      suggested: !('application' in of && matchedBy === 'only_grant'),
    }));
  return [...parties, ...grants];
}

/** Who in the records is in the email: nobody chooses that, so it is said and not asked. */
function PeopleInIt({ preview, of }: { preview: EmailPreview; of: Of }) {
  const people = preview.parties.filter(
    ({ id, kind }) => kind === 'person' && !('party' in of && of.party === id),
  );
  const names = (about: boolean) =>
    both.format(people.filter((person) => person.about === about).map(({ name }) => name));
  const main = names(true);
  const others = names(false);
  if (people.length === 0) return null;
  return (
    <p className="text-body text-ink wrap-anywhere">
      {main !== '' &&
        `${main} ${preview.direction === 'sent' ? 'was sent it' : 'wrote it'}, so it goes on their timeline too. `}
      {others !== '' &&
        `It is also between or about ${others}, so it is listed with their emails but is not on their timeline.`}
    </p>
  );
}

function FileOne({
  email,
  of,
  onFiled,
}: {
  email: EmailToRead;
  of: Of;
  onFiled: (email: LoggedEmail) => void;
}) {
  const requestKey = useRequestKey();
  const loaded = useLoad(readEmail, email.file);
  const found = loaded.state.status === 'ready' ? suggestionsIn(loaded.state.value, of) : [];
  /** What is ticked, once the member has changed it. */
  const [changed, setChanged] = useState<readonly string[] | null>(null);
  const [others, setOthers] = useState<readonly FoundPerson[]>([]);
  const ticked = changed ?? found.filter(({ suggested }) => suggested).map(({ value }) => value);
  const options = [
    ...found,
    ...others.map(({ id, label }) => ({
      value: `${PARTY}${id}`,
      name: label,
      why: 'Chosen by you',
    })),
  ];
  const form = useSubmit(['records'], async () => {
    const records = recordsOf(ticked, of);
    onFiled(await fileEmail(email.file, records, requestKey(records)));
    email.next();
  });
  const here = 'party' in of ? 'this record' : 'this page and on whoever applied';
  return (
    <EmailDialog
      title={email.place === null ? 'File this email' : `File email ${email.place}`}
      description={`It is filed on ${here}, and only your team can see it. Fairfold cannot check who really sent an email that is added by hand, so it shows that you added it.`}
      loaded={loaded}
      submit="File it"
      form={form}
      onClose={email.next}
    >
      {(preview) => (
        <>
          <EmailInBrief
            email={{
              ...preview,
              from:
                preview.from.name === null
                  ? preview.from.address
                  : `${preview.from.name} <${preview.from.address}>`,
            }}
          />
          {preview.filedAs !== null && (
            <p className="text-body text-ink">
              <Link to={emailPath(preview.filedAs)}>This email is filed already.</Link> Filing it
              here adds the records it is not on yet, and keeps one copy.
            </p>
          )}
          <PeopleInIt preview={preview} of={of} />
          {options.length > 0 && (
            <CheckboxGroup
              id="records"
              name="records"
              legend="File it on these too"
              error={form.errorFor('records')}
              values={ticked}
              onValuesChange={setChanged}
              options={options.map(({ value, name, why }) => ({
                value,
                label: (
                  <>
                    {name} <span className="text-muted">{why}</span>
                  </>
                ),
              }))}
            />
          )}
          {preview.notInRecords.length > 0 && (
            <p className="text-sm text-muted wrap-anywhere">
              Not in your records: {preview.notInRecords.join(', ')}
            </p>
          )}
          <PersonPicker
            label="Somebody else"
            hint="Search by name or email, and choose from the results."
            onPick={(person) => {
              const value = `${PARTY}${person.id}`;
              if (!options.some((option) => option.value === value)) setOthers([...others, person]);
              setChanged([...new Set([...ticked, value])]);
            }}
          />
        </>
      )}
    </EmailDialog>
  );
}

/** The way to add an email to a record or a grant, for a member who may change records. */
export function FileEmail({ of, onFiled }: { of: Of; onFiled: (email: LoggedEmail) => void }) {
  if (!useCan('crm.records.manage')) return null;
  return (
    <DropEmail prompt="Drop the email to file it here">
      {(email) => <FileOne key={email.key} email={email} of={of} onFiled={onFiled} />}
    </DropEmail>
  );
}
