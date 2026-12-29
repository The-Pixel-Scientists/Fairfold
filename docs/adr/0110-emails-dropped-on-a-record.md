# ADR 0110: Adding an email by dropping it on the page

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

An email reaches Fairfold today in two ways. A member copies it to the logging
address ([ADR 0062](0062-logged-email.md)), or somebody replies to a
conversation ([ADR 0096](0096-recorded-conversations-by-email.md)). Both need
the operator to have set up incoming mail, and neither helps with the email
that arrived last month. Aaron asked for a member to be able to drag an email
from their mail program onto a page.

Constraints:

- A file can be written by anyone. Nothing in it proves who sent it.
- An email about a grant may be private to the team, or may be something the
  grantee said to the funder. Only the member knows which.
- A web page gets only what the mail program hands it. From the programs'
  published documentation, as at December 2026:

| Mail program                            | What dropping an email gives the page |
| --------------------------------------- | ------------------------------------- |
| Classic Outlook on Windows              | The email, as a `.msg` file           |
| Thunderbird on Windows                  | The email, as an `.eml` file          |
| New Outlook, and Outlook on the web     | A name only Outlook understands       |
| Mail on a Mac                           | A link that only that Mac can open    |
| Gmail                                   | No file. A saved copy is an `.eml`    |

## Options considered

1. **An add-in for each mail program.** It is the only way to take a drag
   straight from new Outlook. It is one more thing for each funder's
   administrator to approve, and does nothing for the other programs.
2. **Read members' mailboxes** through Microsoft or Google. ADR 0062 turned
   this down, since it reads far more mail than anyone means to keep.
3. **Take the file on the page**, by dropping, choosing or pasting it.

## Decision

Option 3 (migrations 0520 and 0521). An Outlook add-in can follow, and would
use the same routes.

### Where an email goes

It goes where the member drops it, into the tables that hold emails already.

- **On a person, an organisation, a grant or an application**, it is a logged
  email in CRM. Only the team can see it. It needs the right to change CRM
  records. On a grant or an application it also goes on whoever applied.
- **On a conversation**, it becomes a message from the person who wrote it, and
  the people in the conversation can read it in the portal. Dropped on the list
  of conversations, it starts a new one. A change can then be made from it
  ([ADR 0097](0097-changes-made-from-a-message.md)). An email the team sent is
  refused here, since it would go in as somebody else's words.

### Seen first, then kept

Dropping an email reads it and shows who sent it, when, what it says, what
is attached and which records it seems to be about. Nothing is kept until the
member confirms, and the file is then sent again. Several dropped together are
taken one after another.

Fairfold only suggests records. It matches as ADR 0062 does, by address, by a
grant's reference, and by a person's only grant.

### Never vouched for

- Each email says how it came. The API can write only the kind that says a
  member added it, and the database refuses anything else from it, so a
  dropped email can never look like one the relay checked.
- The record names the member who added it. In the portal the message says it
  was added by the funder.
- A member chooses who wrote a message. Fairfold picks them only when the
  address is that person's, and says so when nobody has it.

### One copy

An email is known by its Message-ID. Filing one that CRM holds already adds the
records it is not yet on. Adding one to a conversation that has it is refused.

### Reading the file

- `.eml` files go through the reader that incoming mail uses. `.msg` files are
  read by code of our own. Microsoft publishes the format, and little of it is
  needed. The file is not trusted, so the reader checks every length and stops
  at set limits. The package `@kenjiuno/msgreader` is maintained and is the
  alternative if ours proves a burden.
- Attachments get the same checks as any other upload, including the virus
  scan. One that is refused is listed with the reason.
- The original file is not kept, only the words and the attachments. HTML is
  turned into text.
- An email can be up to 10 MB with its attachments.

### Kept, given and erased

- On a record, a dropped email is kept as long as the CRM records it is on. In
  a conversation, it is kept as long as the conversation. It has no time limit
  of its own.
- A subject access export includes it. Erasing a person blanks each email they
  are in and deletes its attachments.
- Two gaps in this were found and closed for all logged emails, dropped or not.
  An export now lists the names of the attachments, and erasing a person also
  removes those names and the email's subject from everyone else's timeline.
  Migration 0521 does the same for emails erased before it.

## Consequences

- A funder needs no mail set-up to keep an email on a record.
- Members who use new Outlook, a Mac or Gmail save the email first. The page
  tells them how when they drop one that did not come through.
- A message somebody added by hand is only as good as their word. The record
  says so.
- What each mail program hands over is theirs to change. Choosing the file
  works whatever they do.
- Rolling back migration 0520 is refused while any email was added this way.
