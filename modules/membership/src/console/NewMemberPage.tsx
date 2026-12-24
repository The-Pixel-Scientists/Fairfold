// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adds someone from the shared record: an application that arrived another
// way, to be answered like any other, or a member the organisation had
// before it used Fairfold, with the term they are part way through.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  chosen,
  LinkButton,
  named,
  naming,
  PickedField,
  TextField,
  topField,
} from '@pixel-scientists/ui/tool';
import type { Found } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import {
  addMembershipApplication,
  addMembershipMember,
  formatGradePrice,
  membershipMessages,
} from '../contracts/index.ts';
import type { MemberChoices, PartyKind } from '../contracts/index.ts';
import { ContactsField } from './ContactsField.tsx';
import { findOrganisations, loadChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { applicationPath, memberPath, MEMBERS_PATH, MEMBERSHIP_PATH } from './paths.ts';

/** `application` for someone still to be accepted, `member` for someone who belongs already. */
type How = 'application' | 'member';

function Form({ choices }: { choices: MemberChoices }) {
  const navigate = useNavigate();
  const [how, setHow] = useState<How>('application');
  const [kind, setKind] = useState<PartyKind>('person');
  const [party, setParty] = useState<Found | null>(null);
  const [contactIds, setContactIds] = useState<string[]>([]);
  const [draft, setDraft] = useState({
    gradeId: '',
    message: '',
    number: '',
    joinedOn: '',
    startsOn: '',
    endsOn: '',
    note: '',
  });
  const [savedTo, setSavedTo] = useState<string | null>(null);
  useLeaveGuard(savedTo === null && party !== null);

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedTo !== null) navigate(savedTo);
  }, [savedTo, navigate]);

  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const pick = (next: Found | null) => {
    setParty(next);
    setContactIds([]);
  };
  const form = useSubmit(
    how === 'application'
      ? ['partyId', 'contactIds', 'gradeId', 'message']
      : ['partyId', 'contactIds', 'gradeId', 'number', 'joinedOn', 'startsOn', 'endsOn', 'note'],
    naming(topField, async () => {
      const who = {
        kind,
        partyId: chosen('partyId', party?.id ?? '', membershipMessages.party),
        gradeId: chosen('gradeId', draft.gradeId, 'Choose a grade.'),
        contactIds,
      };
      if (how === 'application') {
        const application = await call(addMembershipApplication, {
          body: { ...who, message: draft.message },
        });
        setSavedTo(applicationPath(application.id));
        return;
      }
      const member = await call(addMembershipMember, {
        body: {
          ...who,
          number: draft.number.trim() === '' ? null : draft.number,
          joinedOn: draft.joinedOn,
          startsOn: draft.startsOn,
          endsOn: draft.endsOn === '' ? null : draft.endsOn,
          note: draft.note,
        },
      });
      setSavedTo(memberPath(member.id));
    }),
  );
  const grades = choices.grades.filter(({ who }) => who === 'either' || who === kind);
  const grade = grades.find(({ id }) => id === draft.gradeId);
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="how"
            label="What you are adding"
            none={null}
            value={how}
            onChange={(value) => {
              setHow(value === 'member' ? 'member' : 'application');
            }}
            options={[
              { value: 'application', label: 'An application, to be answered here' },
              { value: 'member', label: 'Someone who is a member already' },
            ]}
          />
          <ChoiceField
            form={form}
            id="kind"
            label="A person or an organisation"
            none={null}
            value={kind}
            onChange={(value) => {
              setKind(value === 'organisation' ? 'organisation' : 'person');
              pick(null);
              set('gradeId')('');
            }}
            options={[
              { value: 'person', label: 'A person' },
              { value: 'organisation', label: 'An organisation' },
            ]}
          />
          {kind === 'person' ? (
            <PickedField
              key="person"
              id="partyId"
              label="Person"
              hint="Search the shared record by name or email. If they are not in it yet, add them in CRM first."
              another="Choose someone else"
              kind="party.person"
              picked={party}
              onChange={pick}
              error={form.errorFor('partyId')}
            />
          ) : (
            <PickedField
              key="organisation"
              id="partyId"
              label="Organisation"
              hint="Search the shared record by name. If it is not in it yet, add it in CRM first."
              another="Choose another organisation"
              find={findOrganisations}
              picked={party}
              onChange={pick}
              error={form.errorFor('partyId')}
            />
          )}
          {kind === 'organisation' && party !== null && (
            <ContactsField
              key={party.id}
              form={form}
              organisationId={party.id}
              value={contactIds}
              onChange={setContactIds}
            />
          )}
          <ChoiceField
            form={form}
            id="gradeId"
            label="Grade"
            value={draft.gradeId}
            onChange={set('gradeId')}
            options={named(grades)}
            {...(grade === undefined ? {} : { hint: formatGradePrice(grade, choices.currency) })}
          />
        </div>
      </Panel>
      {how === 'application' ? (
        <Panel title="Their application">
          <AreaField
            form={form}
            id="message"
            label="What they wrote (optional)"
            hint="Whoever answers it reads this. The answer is emailed to them if your settings say so."
            rows={6}
            value={draft.message}
            onChange={set('message')}
          />
        </Panel>
      ) : (
        <Panel title="The term they are in">
          <div className="flex flex-col gap-5">
            <p className="max-w-prose text-body text-muted">
              Fairfold does not ask them to pay for this term. It asks for the next one when this
              one is about to end.
            </p>
            <TextField
              form={form}
              id="number"
              label="Member number (optional)"
              hint={`Leave it empty to give them the next one, ${choices.nextNumber}.`}
              className="max-w-56"
              value={draft.number}
              onChange={set('number')}
            />
            <div className="grid gap-5 sm:grid-cols-3">
              <TextField
                form={form}
                id="joinedOn"
                type="date"
                label="First joined"
                max={choices.today}
                value={draft.joinedOn}
                onChange={set('joinedOn')}
              />
              <TextField
                form={form}
                id="startsOn"
                type="date"
                label="Term started"
                value={draft.startsOn}
                onChange={set('startsOn')}
              />
              <TextField
                form={form}
                id="endsOn"
                type="date"
                label="Last day of it"
                hint="Empty means for life."
                value={draft.endsOn}
                onChange={set('endsOn')}
              />
            </div>
            <AreaField
              form={form}
              id="note"
              label="Working note (optional)"
              hint="Staff read this."
              value={draft.note}
              onChange={set('note')}
            />
          </div>
        </Panel>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {how === 'application' ? 'Add application' : 'Add member'}
        </Button>
        <LinkButton to={MEMBERS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <Form choices={choices} />}
    </WhenLoaded>
  );
}

export default function NewMemberPage() {
  return (
    <Gate permission="membership.records.manage" title="Add a member">
      <PageHeader
        title="Add a member"
        description="A person or an organisation from your shared record. Someone who left or lapsed can be added again and keeps their history."
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Members', to: MEMBERS_PATH },
          { label: 'Add a member' },
        ]}
      />
      <Body />
    </Gate>
  );
}
