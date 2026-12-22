# ADR 0069: Trustees in the portal, the registers, and reviewers' interests

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Governance holds boards, meetings, decisions and declared interests, and only
staff can see any of it (#394). Trustees are the people it is about, and
they get their packs by email. Three more registers that a board answers for,
its risks, policies and incidents, are kept in spreadsheets. And a reviewer
may have declared an interest in the very organisation they are asked to
score, with nothing in Fairfold to notice.

Constraints:

- A trustee is a person on the shared record. An account is not tied to a
  person because their email addresses match
  ([ADR 0017](0017-people-and-user-accounts.md)).
- Every portal permission so far is about a person's own applications. A
  trustee reads records that belong to the organisation.
- A person who signs in to the console needs an authenticator app. Asking
  that of a trustee who reads four packs a year would keep the packs in their
  inbox.
- Records about people at risk must not go into a register most staff can
  open ([ADR 0037](0037-record-level-permissions.md)).

## Options considered

How a trustee gets in:

1. **A console account with a narrow role.** The console is built for daily
   work, its session is short, and one wrong role shows a trustee every
   application.
2. **Links to each pack, with no account.** Easy, and anyone who is forwarded
   the email can read the minutes. There is no way to end access, and nothing
   says who has read a policy.
3. **The portal, by invitation.** One account, which they may already have as
   an applicant, and a set of pages of their own.

Who sees which trustees' records:

4. **Every board, for anyone with the role.** Simple, and it shows a
   subcommittee's papers to everybody.
5. **The groups in which the person holds an open seat.** Follows the record
   that is already kept.

## Decision

Options 3 and 5.

### Letting a trustee in

- `governance.trustee_access` ties one membership to one person. It is made
  only by an invitation that a member of staff sends, and never because two
  addresses match. Sending one, sending it again and ending access each need
  a recent sign-in.
- Only someone who holds an open seat can be invited.
- The link carries 32 random bytes in its fragment, so it reaches no access
  log. The database keeps a SHA-256 of it. It works once and for 14 days.
  Sending another stops the first.
- Whoever opens the link takes it up with the account they are signed in to.
  The invitation page shows that account's address before they agree. This is
  the same trust that an invitation to the team rests on.
- If the person's record is already tied to an account, access starts at
  once and no link is sent.
- Taking it up adds the `trustee` role to their membership. That role grants
  one permission of use, `governance.boards.attend`, in the portal. It opens
  nothing in the console.
- The address the invitation went to is deleted when it is taken up, ended
  or erased. The row stays, as the record of who had access and when.

### What a trustee sees

Every page finds its records through the person's access and their open seats,
in the query itself. A meeting of a group they do not sit on is not found,
whichever id they try. They see:

- their groups' meetings, agendas and board packs. The pack leaves out the
  funding figures behind an application, which staff see only with permission
  to read applications;
- decisions with the count of a vote. How each person voted is in the pack
  and the minutes, not in a list to be searched;
- minutes once they are approved. A draft reaches them only in the pack for the
  next meeting, which puts it to them for approval;
- policies in force that trustees are asked to read, and the rest in force;
- what they have declared themselves, which they can add to, end and confirm.

When a seat ends, its group's records go with it. When access ends, the role
goes too, at once.

### The registers

- **Risks** have a likelihood and an impact from 1 to 5, and a score that
  multiplies them. A rating is a row that is never changed, so the picture
  over time comes from what was judged on each day and not from today's view
  of it. The organisation sets the words for each level, where medium and
  high begin, the categories and how often to review.
- **Policies** have versions. A version is a draft until someone records
  that it was approved, by which decision and from when. After that the
  database refuses any change to it. Approving a version puts it in front of
  everyone who is asked to read it, and sets the next review. Fairfold
  records an approval that people made. It does not approve anything.
- **A reading** names the version. A new version starts the count again, and
  nobody can confirm a version they were not shown.
- **Incidents** have a severity from 1 to 4, what was done, what was learned
  and which outside bodies were told. They have two permissions of their own.
  One cannot be closed until it says what was done.
- Safeguarding concerns about a person do not go here, and the form says so.
  They wait for restricted records and emergency access (ADR 0037).
- Actions on a risk or an incident are tasks on the shared list, so they
  turn up in My tasks with everything else.

### Interests and reviewers

- When reviewers are assigned by hand, Grants asks Governance whether any of
  them has a current declared interest in one of the applicants. Governance
  answers with who and which, never with what the interest is.
- The organisation chooses what happens. **Warn**, the default, names the
  reviewer and asks the member to say that they have considered it. **Stop**
  refuses.
- Automatic assignment always leaves an interested reviewer out. Nobody is
  there to weigh it up.
- A reviewer's own declaration on one application, made while reviewing,
  works as before.
- Everyone who may review, and every trustee, can declare their own
  interests, and is asked to confirm them as often as the organisation says.
  A confirmation is a dated row, so "I have none" is on record too.

### Keeping and removing

- The registers, readings and confirmations are kept for the tenant's life:
  they are the record of how it was run.
- Subject access gives a person their confirmations, their access and the
  policies their account read. Erasing a person ends their access and removes
  the address. Merging two records moves both, unless the surviving record
  already has access of its own.
- The warehouse gets risks, their ratings, policies, and an incident's kind,
  severity and dates. It never gets an incident's title or anything written
  about what happened.

## Consequences

- An account that is both a trustee and an applicant sees both sets of
  pages. Most trustees will have only the one.
- Someone whose invitation is forwarded could take it up in the wrong
  account. The page shows which account it is, the console shows who has
  access, and ending it takes one step.
- The check of reviewers knows only what people have declared and linked to
  an organisation's record. An interest written in words, and not yet linked,
  is not matched. The register shows which those are.
- A trustee cannot vote or comment in the portal. Decisions are still
  recorded by whoever takes the minutes.
