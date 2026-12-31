// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own page: what needs doing first (something to pay, a renewal,
// a record asked for), then where each membership stands, and what it has
// cost. Someone who looks after an organisation's membership has it here too.

import { apiBasePath } from '@pixel-scientists/domain/api';
import {
  downloadMyCertificate,
  formatDay,
  formatInstantDay,
  formatPrice,
  getMyMemberships,
  leaveMyMembership,
  renewMyMembership,
  withdrawMyMembershipApplication,
} from '@pixel-scientists/membership/contracts';
import type { MyMembership, MyMemberships } from '@pixel-scientists/membership/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  FormField,
  Link,
  Select,
  Tag,
  buttonLook,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block, Paragraphs } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { AskFirst, Facts, OwnScreen, Said, useChange } from '../own/parts.tsx';
import type { Change } from '../own/parts.tsx';
import { SavedNotice } from '../party/Saved.tsx';
import { useRead } from '../party/useRead.ts';
import {
  MEMBERSHIP_PATH,
  MEMBER_DEVELOPMENT_PATH,
  MEMBER_DIRECTORY_PATH,
  MEMBER_EVENTS_PATH,
  memberDevelopmentPath,
  memberEntryPath,
} from '../paths.ts';
import { Charges, MemberPage, highlighted, standingWords } from './parts.tsx';

const readMine = () => callApi(getMyMemberships, {});

/** How many settled amounts show before the rest. */
const RECENT = 5;

interface PartProps {
  membership: MyMembership;
  all: MyMemberships;
  change: Change<MyMemberships>;
}

/** What a membership is called: whose it is when it is an organisation's, else what it is. */
const titleOf = ({ kind, name, grade }: MyMembership): string =>
  kind === 'organisation' ? (name ?? 'Your organisation') : grade.name;

/** A review of their development record: what is asked, or what was decided. */
function ReviewPart({ review }: { review: NonNullable<MyMemberships['review']> }) {
  const { status, title, words, replyBy, answer, year } = review;
  if (status === 'excused') return null;
  const asked = status === 'asked' || status === 'returned';
  const said = {
    asked: `We have picked your development record to look at. Send it by ${formatDay(replyBy)}.`,
    returned: `We need a little more in your development record. Send it again by ${formatDay(replyBy)}.`,
    sent: 'You have sent your development record. We will tell you once we have looked at it.',
    met: 'We have looked at your development record, and it is all in order.',
    not_met: 'We have looked at your development record, and it does not meet what we ask for.',
  }[status];
  return (
    <Block title={title} {...(asked ? { className: highlighted } : {})}>
      <p className="max-w-prose text-body text-ink">{said}</p>
      {asked && words !== '' && <Paragraphs text={words} />}
      {answer !== '' && <Paragraphs text={answer} />}
      <div>
        <Link
          to={memberDevelopmentPath(year)}
          {...buttonLook(asked ? 'primary' : 'secondary', 'w-full sm:w-auto')}
        >
          {asked ? 'Check your record and send it' : 'See your record'}
        </Link>
      </div>
    </Block>
  );
}

function ApplicationPart({ membership, change }: PartProps) {
  const timeZone = useTenantTimeZone();
  const { application } = membership;
  if (application === null) return null;
  const { status, grade, sentAt, words } = application;
  const moving = application.kind === 'change';
  const what = moving ? `to move to ${grade}` : `to join as ${grade}`;
  const said =
    status === 'accepted'
      ? `We have accepted your application ${what}.`
      : status === 'refused'
        ? `We have not accepted your application ${what}.`
        : `You applied ${what} on ${formatInstantDay(sentAt, timeZone)}. We will email you once we have an answer.`;
  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-prose text-body text-ink">{said}</p>
      {words !== '' && <Paragraphs text={words} />}
      {status === 'waiting' && (
        <div>
          <AskFirst
            label="Withdraw application"
            about={what}
            title="Withdraw this application?"
            description={`We will stop looking at your application ${what}. You can apply again.`}
            confirm="Withdraw application"
            keep="Keep my application"
            pending={change.pending}
            action={() =>
              change.run(
                () =>
                  callApi(withdrawMyMembershipApplication, {
                    params: { memberId: membership.id },
                  }),
                'Your application is withdrawn.',
              )
            }
          />
        </div>
      )}
    </div>
  );
}

function RenewPart({ membership, all, change }: PartProps) {
  const { renewal, endsOn, graceUntil, grade } = membership;
  if (renewal === null) return null;
  const free = renewal.priceMinor === 0;
  const price = formatPrice(renewal.priceMinor, all.currency);
  const ends =
    endsOn === null
      ? ''
      : endsOn < all.today
        ? `Your membership ran to ${formatDay(endsOn)}.`
        : `Your membership runs to ${formatDay(endsOn)}.`;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-ink">Renew your membership</h3>
      <p className="max-w-prose text-body text-ink">
        {[
          ends,
          graceUntil === null ? '' : `You have until ${formatDay(graceUntil)} to renew.`,
          free ? 'Renewing is free.' : `Renewing costs ${price}.`,
        ]
          .filter((text) => text !== '')
          .join(' ')}
      </p>
      <div>
        <AskFirst
          label="Renew"
          about={titleOf(membership)}
          title={`Renew ${grade.name}?`}
          description={
            free
              ? 'Your next term starts when this one ends.'
              : `We will ask you for ${price} and show you how to pay. Your next term starts once you have paid.`
          }
          confirm="Renew"
          keep="Not now"
          tone="primary"
          pending={change.pending}
          action={() =>
            change.run(
              () => callApi(renewMyMembership, { params: { memberId: membership.id } }),
              free ? 'You have renewed.' : `You have renewed. There is ${price} to pay.`,
            )
          }
        />
      </div>
    </div>
  );
}

function OwedPart({ membership, all }: PartProps) {
  if (membership.owed.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-ink">To pay</h3>
      <Charges charges={membership.owed} />
      <h4 className="text-body font-semibold text-ink">How to pay</h4>
      {all.payWords === '' ? (
        <p className="max-w-prose text-body text-ink">
          Contact us and we will tell you how to pay.
        </p>
      ) : (
        <Paragraphs text={all.payWords} />
      )}
      {membership.number !== null && (
        <p className="max-w-prose text-body text-ink">
          {`Give your member number, ${membership.number}, so we know it is from you.`}
        </p>
      )}
    </div>
  );
}

function Leave({ membership, all, change }: PartProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const title = titleOf(membership);
  const ahead = membership.leaving.paid.filter(({ coversFrom }) => coversFrom > all.today);
  return (
    <>
      <Button
        className="w-full sm:w-auto"
        onClick={() => {
          setOpen(true);
        }}
      >
        Leave <span className="sr-only">{title}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!change.pending) setOpen(next);
        }}
        title="End this membership?"
        description="It ends today. We keep what you have paid and what you logged, and you can apply to join again."
        actions={
          <>
            <Button
              variant="danger"
              aria-disabled={change.pending || undefined}
              onClick={() => {
                void change
                  .run(
                    () =>
                      callApi(leaveMyMembership, {
                        params: { memberId: membership.id },
                        body: { reasonId: reason === '' ? null : reason },
                      }),
                    `You have left ${title}.`,
                  )
                  .then(() => {
                    setOpen(false);
                  });
              }}
            >
              End membership
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              Keep my membership
            </Button>
          </>
        }
      >
        {ahead.map(({ words, coversFrom, paidMinor }) => (
          <p key={coversFrom} className="mb-4 text-body text-ink">
            {`You have paid ${formatPrice(paidMinor, all.currency)} for ${words}, for the term from ${formatDay(coversFrom)}. That term goes when you leave. Ask us about the money if you want it back.`}
          </p>
        ))}
        {membership.leaving.places.length > 0 && (
          <div className="mb-4 text-body text-ink">
            <p>These places at events stay booked. Give up any you no longer want first:</p>
            <ul className="mt-1 list-disc pl-5">
              {membership.leaving.places.map(({ title: event, startsOn }, index) => (
                <li key={index}>{`${event}, ${formatDay(startsOn)}`}</li>
              ))}
            </ul>
          </div>
        )}
        {all.leavingReasons.length > 0 && (
          <FormField id="leaving-reason" label="Why are you leaving? (optional)">
            <Select
              value={reason}
              onChange={(event) => {
                setReason(event.currentTarget.value);
              }}
            >
              <option value="">Choose one</option>
              {all.leavingReasons.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </Dialog>
    </>
  );
}

function PaidPart({ membership }: { membership: MyMembership }) {
  const [all, setAll] = useState(false);
  const { settled } = membership;
  if (settled.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-ink">What you have paid</h3>
      <Charges charges={all ? settled : settled.slice(0, RECENT)} />
      {!all && settled.length > RECENT && (
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              setAll(true);
            }}
          >
            Show all {String(settled.length)}
          </Button>
        </div>
      )}
    </div>
  );
}

function DirectoryPart({ membership, all }: PartProps) {
  if (membership.directory === null) return null;
  const { shown, forAnyone } = membership.directory;
  const open = all.directoryFor === 'anyone';
  const readers = open && forAnyone ? 'Anyone' : 'Other members';
  return (
    <div className="flex flex-col items-start gap-1">
      <h3 className="text-body font-semibold text-ink">In the directory</h3>
      <p className="max-w-prose text-body text-ink">
        {shown
          ? `${readers} can find ${membership.kind === 'person' ? 'you' : 'it'} in the directory.`
          : `${membership.kind === 'person' ? 'You are' : 'It is'} not in the directory.`}
        {shown && open && !forAnyone
          ? ' Anyone can now look in the directory. Save your entry again if you want them to find it too.'
          : ''}
      </p>
      <Link to={memberEntryPath(membership.id)} className={standaloneLink}>
        {shown ? 'Change what it says' : 'Choose to be found'}
        <span className="sr-only">{` for ${titleOf(membership)}`}</span>
      </Link>
    </div>
  );
}

function Membership(props: PartProps) {
  const { membership } = props;
  const { standing, joinedOn, endsOn, forLife, number, postNominals, grade, kind } = membership;
  const { tone, words } = standingWords[standing];
  const facts = [
    { term: 'Grade', words: kind === 'organisation' ? grade.name : '' },
    { term: 'Member number', words: number ?? '' },
    { term: 'Member since', words: joinedOn === null ? '' : formatDay(joinedOn) },
    {
      term: endsOn !== null && endsOn < props.all.today ? 'Ran to' : 'Runs to',
      words: forLife ? 'For life' : endsOn === null ? '' : formatDay(endsOn),
    },
    // Somebody who has only applied may not use them yet.
    { term: 'Letters after your name', words: joinedOn === null ? '' : postNominals },
  ].filter((fact) => fact.words !== '');
  return (
    <Block
      title={titleOf(membership)}
      className="rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6"
    >
      <div className="flex flex-col gap-6">
        <div>
          <Tag tone={tone}>{words}</Tag>
        </div>
        <Facts facts={facts} className="flex flex-col gap-3 sm:grid sm:grid-cols-2 sm:gap-x-6" />
        {membership.certificate && (
          <div>
            <a
              href={`${apiBasePath}${downloadMyCertificate.path.replace(':memberId', membership.id)}`}
              download
              {...buttonLook('secondary', 'w-full sm:w-auto')}
            >
              Download your certificate (PDF){' '}
              <span className="sr-only">for {titleOf(membership)}</span>
            </a>
          </div>
        )}
        <ApplicationPart {...props} />
        <OwedPart {...props} />
        <RenewPart {...props} />
        <DirectoryPart {...props} />
        <PaidPart membership={membership} />
        {(membership.canChangeGrade || membership.canLeave) && (
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {membership.canChangeGrade && (
              <Link to={MEMBERSHIP_PATH} {...buttonLook('secondary', 'w-full sm:w-auto')}>
                Change grade <span className="sr-only">for {titleOf(membership)}</span>
              </Link>
            )}
            {membership.canLeave && <Leave {...props} />}
          </div>
        )}
      </div>
    </Block>
  );
}

/** Where a member goes from here. */
function MorePages({ all }: { all: MyMemberships }) {
  const pages = [
    ...(all.memberships.some(({ joinedOn }) => joinedOn !== null)
      ? [
          {
            to: MEMBER_EVENTS_PATH,
            label: "Members' events",
            text: 'Book a place, or see those you have been to.',
          },
        ]
      : []),
    ...(all.development
      ? [
          {
            to: MEMBER_DEVELOPMENT_PATH,
            label: 'Professional development',
            text: 'Plan your year, and record what you do and learn.',
          },
        ]
      : []),
    ...(all.canSearchDirectory
      ? [
          {
            to: MEMBER_DIRECTORY_PATH,
            label: 'Find a member',
            text: 'Look through the members who chose to be found.',
          },
        ]
      : []),
  ];
  if (pages.length === 0) return null;
  return (
    <Block title="As a member">
      <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
        {pages.map(({ to, label, text }) => (
          <li key={to} className="flex flex-col py-3">
            <Link to={to} className={`${standaloneLink} font-semibold`}>
              {label}
            </Link>
            <p className="text-body text-muted">{text}</p>
          </li>
        ))}
      </ul>
    </Block>
  );
}

const seeGrades = (
  <Link to={MEMBERSHIP_PATH} {...buttonLook('primary', 'w-full sm:w-auto')}>
    See how to join
  </Link>
);

function Mine({ first }: { first: MyMemberships }) {
  const change = useChange(first);
  const all = change.data;
  const { memberships, review } = all;
  // One that is over is only worth its place while there is nothing newer to say.
  const again = memberships.length > 0 && !memberships.some(({ canLeave }) => canLeave);
  const waiting = memberships.some(({ application }) => application?.status === 'waiting');
  return (
    <>
      <Said said={change.said} />
      {memberships.length === 0 ? (
        all.setUp ? (
          <EmptyState title="You are not a member yet" action={seeGrades}>
            <p>Once you join, this page shows where you stand and what there is to pay.</p>
          </EmptyState>
        ) : (
          <EmptyState title="Membership is not open yet">
            <p>Once it is, this page shows how to join.</p>
          </EmptyState>
        )
      ) : (
        <>
          {review !== null && <ReviewPart review={review} />}
          {memberships.map((membership) => (
            <Membership key={membership.id} membership={membership} all={all} change={change} />
          ))}
          {again && !waiting && <div>{seeGrades}</div>}
          <MorePages all={all} />
        </>
      )}
    </>
  );
}

function YourMembership() {
  const { read, retry } = useRead(readMine);
  return (
    <MemberPage top title="Your membership" intro={<SavedNotice />} read={read} retry={retry}>
      {(mine) => <Mine first={mine} />}
    </MemberPage>
  );
}

export default function MyMembershipPage() {
  return (
    <OwnScreen>
      <YourMembership />
    </OwnScreen>
  );
}
