# ADR 0096: Recorded conversations by email

- **Status:** proposed
- **Date:** 2026-12-28
- **Deciders:** Aaron Gardner

## Context

An application or a grant had one thread of messages, in the portal alone.
Whoever wrote was emailed only that something was waiting. So staff who wanted
an answer wrote from their own mailbox, and what was agreed about a grant sat
there and nowhere on the grant.

A grant needs several conversations at once, about a report, a bank account, a
new date. Some are with everyone at the recipient and some with one of them.
And whatever Fairfold sends by itself, such as a reminder, belongs in the same
record as what people write.

Constraints:

- Anyone can write any From address ([ADR 0062](0062-logged-email.md)).
- Many servers send email and receive none. They must lose nothing.
- An organisation that already receives mail for logged email should have
  nothing more to set up.
- Emailed words sit in mailboxes nobody here can delete from.

## Options considered

1. **Send from each member's own mailbox**, through Microsoft or Google. It
   ties Fairfold to a mail provider and needs a right to read far more mail
   than is meant.
2. **One address for each grant.** Every reply lands in one place, and staff
   sort out which conversation it was and who may see it.
3. **An address for each person in each conversation**, on the domain and
   relay that logged email already uses.

## Decision

Option 3 (migration 0491).

### Conversations

- An application holds any number, each with a subject that does not change.
  Each is with everyone who works on the application, or with one of them.
- **A conversation with one person is seen by them and staff.** Not by their
  colleagues, the person who made the application among them, who get the same
  answer as for one that does not exist.
- A report, the decision and the agreement each have one. What Fairfold emails
  about them is written there, and so is any reply. A request to change a grant
  starts its own.
- The old thread stays as one conversation, called "Messages about your
  application".
- Opening a conversation is a read of personal data and is audited. The list
  is not, so the page opens none by itself.

### Email out

- A message is emailed to each person it is with, from the organisation's
  usual sender, with its words in it. The member can keep the words out, and
  the email then says only that a message is waiting and takes no reply.
- Recipients see the organisation's name and never a member's.

### Replies in

- Each person has an address in each conversation, `log+<token>@<domain>`,
  with a token of 32 characters. A logging address has 16, which is how the
  relay's one route tells them apart. There is no new route, relay setting or
  database role. `crm.receive_logged_email()` finds the tenant for both.
- The job reads a reply as `app_mail_log`, takes off the email it answers, and
  scans and stores what came attached.
- **It becomes a message only if the relay vouches for the sender and the
  sender is in the conversation now.** It is then theirs, whichever address it
  was sent to, so a reply to an email someone passed on is still under the
  right name.
- **Anything else waits for staff**, who see why: nobody vouched for it, the
  address is not known here, it is an automatic reply, or it holds no words.
  They add it as that person's message or set it aside, which deletes its words
  and files. Logged email drops what it cannot vouch for. Here somebody was
  asked a question, so a dropped answer would be a failure nobody sees.
- The raw email is deleted as soon as it has been read.

### Without mail coming in

The three `TPS_MAIL_LOG_*` settings are what turn replies by email on. Without
them each email has no reply address and links to the conversation in the
portal, and everything else works.

The worker now reads two of them, the domain and the relay's name. It is never
given the relay's secret.

## Consequences

- The record is complete only for what goes through Fairfold. An email sent
  from a member's own mailbox is still outside it, unless they copy the
  logging address. Since [ADR 0110](0110-emails-dropped-on-a-record.md) a
  member can add one they received.
- A conversation with one person is kept from their colleagues in the portal
  and in subject access. An email can still be forwarded.
- Somebody who leaves an application keeps their old reply address. What they
  send to it waits for staff.
- Erasing a person clears the words of the conversations that were theirs, and
  the names, addresses and files of the emails they sent.
- Rolling the migration back is refused while an application holds more than
  one conversation, since the others would be lost.
- An email logged with an attachment was refused as unreadable until now. A
  file can be linked only by its link's own trigger, and logged emails had
  none. The migration adds it.
- Linking a message to the change it led to is left for ADR 0097.
