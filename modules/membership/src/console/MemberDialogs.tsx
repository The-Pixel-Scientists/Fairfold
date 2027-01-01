// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff do about a member, each in a dialog of its own. The first three
// do the same for several members ticked in a list.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import { useSubmit, useTenantTimeZone } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  chosen,
  ConfirmDialog,
  counted,
  FormDialog,
  minorOf,
  money,
  MoneyField,
  named,
  naming,
  refuseFields,
  TextField,
  topField,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addMembershipCharges,
  changeMemberGrade,
  formatDay,
  formatGradePrice,
  lapseMembers,
  membershipMessages,
  recordMemberLeaving,
  renewMembers,
  updateMembershipMember,
} from '../contracts/index.ts';
import type { Done, Member, MemberChoices } from '../contracts/index.ts';
import { ContactsField } from './ContactsField.tsx';
import { nameOf } from './words.ts';

interface SeveralProps {
  memberIds: readonly string[];
  /** Says what was done, and to how many it did not apply. */
  onSaved: (words: string) => void;
  onClose: () => void;
}

const members = (n: number) => counted(n, 'member', 'members');

/** "12 members asked to renew. 3 left as they were, because …" */
const doneWords = ({ done, skipped }: Done, did: string, why: string): string =>
  [
    `${members(done)} ${did}.`,
    ...(skipped === 0 ? [] : [`${counted(skipped, 'was', 'were')} left alone, because ${why}.`]),
  ].join(' ');

/** Asks for the next term of each. */
export function RenewDialog({ memberIds, onSaved, onClose }: SeveralProps) {
  return (
    <ConfirmDialog
      title={`Ask ${members(memberIds.length)} to renew?`}
      description="Each is asked for the price of their grade, and emailed if your settings say so. Anyone with a next term already, or whose term does not end soon, is left alone."
      submit="Ask them"
      onClose={onClose}
      action={async () => {
        const done = await call(renewMembers, { body: { memberIds: [...memberIds] } });
        onSaved(doneWords(done, 'asked to renew', 'it is too soon or they have been asked'));
      }}
    />
  );
}

/** Ends the membership of those whose term is over. */
export function LapseDialog({ memberIds, onSaved, onClose }: SeveralProps) {
  return (
    <ConfirmDialog
      title={`Let the membership of ${members(memberIds.length)} lapse?`}
      description="This is for people who have not renewed. They stop getting what members get, and can join again. What they still owe for time they had stays. Anyone whose term is not over is left alone."
      submit="Let it lapse"
      tone="danger"
      onClose={onClose}
      action={async () => {
        const done = await call(lapseMembers, { body: { memberIds: [...memberIds] } });
        onSaved(doneWords(done, 'lapsed', 'their term is not over'));
      }}
    />
  );
}

/** Asks for money that is not a subscription, such as a replacement certificate. */
export function AskMoneyDialog({
  memberIds,
  choices,
  onSaved,
  onClose,
}: SeveralProps & { choices: MemberChoices }) {
  const [words, setWords] = useState('');
  const [amount, setAmount] = useState<unknown>(null);
  const [dueOn, setDueOn] = useState('');
  const form = useSubmit(
    ['words', 'amountMinor', 'dueOn'],
    naming(topField, async () => {
      const amountMinor = minorOf('amountMinor', amount, membershipMessages.money);
      if (amountMinor === null) {
        refuseFields([{ field: 'amountMinor', message: membershipMessages.money }]);
        return;
      }
      const done = await call(addMembershipCharges, {
        body: { memberIds: [...memberIds], words, amountMinor, dueOn },
      });
      onSaved(doneWords(done, 'asked to pay', 'they are not members now'));
    }),
  );
  return (
    <FormDialog
      title={`Ask ${members(memberIds.length)} for a payment`}
      description="For something other than a subscription. Each owes this amount."
      submit="Ask for it"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="words"
        label="What it is for"
        hint="Members read this beside the amount."
        value={words}
        onChange={setWords}
      />
      <MoneyField
        form={form}
        id="amountMinor"
        label="Amount from each"
        currency={choices.currency}
        value={amount}
        onChange={setAmount}
      />
      <TextField form={form} id="dueOn" type="date" label="Due" value={dueOn} onChange={setDueOn} />
    </FormDialog>
  );
}

interface OneProps {
  member: Member;
  choices: MemberChoices;
  onSaved: (member: Member) => void;
  onClose: () => void;
}

export function GradeDialog({ member, choices, onSaved, onClose }: OneProps) {
  const [gradeId, setGradeId] = useState('');
  const form = useSubmit(
    ['gradeId'],
    naming(topField, async () => {
      onSaved(
        await call(changeMemberGrade, {
          params: { memberId: member.id },
          body: { gradeId: chosen('gradeId', gradeId, 'Choose a grade.') },
        }),
      );
    }),
  );
  const grade = choices.grades.find(({ id }) => id === gradeId);
  return (
    <FormDialog
      title={`Move ${nameOf(member.party)} to another grade`}
      description={`They hold ${member.grade.name} now. The new grade starts today and their term ends when it was going to.`}
      submit="Change grade"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="gradeId"
        label="New grade"
        value={gradeId}
        onChange={setGradeId}
        options={named(
          choices.grades.filter(
            ({ id, who }) =>
              id !== member.grade.id && (who === 'either' || who === member.party.kind),
          ),
        )}
        {...(grade === undefined
          ? {}
          : { hint: `${formatGradePrice(grade, choices.currency)}, from their next term.` })}
      />
    </FormDialog>
  );
}

export function LeaveDialog({ member, choices, onSaved, onClose }: OneProps) {
  const today = todayIn(useTenantTimeZone());
  const [leftOn, setLeftOn] = useState(today);
  const [reasonId, setReasonId] = useState('');
  const form = useSubmit(
    ['leftOn', 'reasonId'],
    naming(topField, async () => {
      onSaved(
        await call(recordMemberLeaving, {
          params: { memberId: member.id },
          body: { leftOn, reasonId: reasonId === '' ? null : reasonId },
        }),
      );
    }),
  );
  // Leaving on an earlier day can come before a term that has begun since.
  const ahead = member.leaving.paid.filter(({ coversFrom }) => coversFrom > leftOn);
  return (
    <FormDialog
      title={`Record that ${nameOf(member.party)} is leaving`}
      description="Their membership ends that day. A subscription asked for a term that has not started is cancelled, and what they owe for time they had stays."
      submit="Record leaving"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="leftOn"
        type="date"
        label="The day they left"
        max={today}
        value={leftOn}
        onChange={setLeftOn}
      />
      <ChoiceField
        form={form}
        id="reasonId"
        label="Why (optional)"
        none="Not said"
        value={reasonId}
        onChange={setReasonId}
        options={named(choices.leavingReasons)}
      />
      {ahead.map(({ words, coversFrom, paidMinor }) => (
        <p key={coversFrom} className="text-body text-ink">
          {`${money(paidMinor, member.currency)} has been paid for ${words}, for the term from ${formatDay(coversFrom)}. It stays under Money, in Paid ahead, then left, until you refund it.`}
        </p>
      ))}
      {member.leaving.places.length > 0 && (
        <div className="text-body text-ink">
          <p>
            These places at events stay booked, at the price they had. Give up any they no longer
            want:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {member.leaving.places.map(({ title, startsOn, person }, index) => (
              <li key={index}>
                {`${title}, ${formatDay(startsOn)}${person === null ? '' : `, ${person}`}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}

/** The note staff keep, and who looks after an organisation's membership. */
export function DetailsDialog({ member, onSaved, onClose }: OneProps) {
  const [note, setNote] = useState(member.note);
  const [contactIds, setContactIds] = useState(member.contacts.map(({ personId }) => personId));
  const opened = useOpened(member);
  const form = useSubmit(
    ['contactIds', 'note'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            updateMembershipMember,
            {
              params: { memberId: member.id },
              body: { note, contactIds },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title="Change details"
      description="Names and addresses are changed in the shared record."
      submit="Save"
      form={form}
      onClose={onClose}
    >
      {member.party.kind === 'organisation' && (
        <ContactsField
          form={form}
          organisationId={member.party.id}
          now={member.contacts}
          value={contactIds}
          onChange={setContactIds}
        />
      )}
      <AreaField
        form={form}
        id="note"
        label="Working note (optional)"
        hint="Staff read this. Members do not see it here, but can ask for a copy of what is held about them."
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}
