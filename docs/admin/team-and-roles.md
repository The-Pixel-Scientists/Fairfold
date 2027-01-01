# Team and roles

Use **Team** to decide who can sign in to the staff console and what each
person can do. You need the **Administrator** role. Choose **Team** in the main
navigation.

The page lists your **Members** with their roles and whether each is **Active**
or **Suspended**. Below that, **Invitations waiting** lists invitations that
nobody has accepted yet.

## Ask for your sign-in again

Every change on this page asks you to confirm it is you. If you signed in more
than five minutes ago, a box titled "Confirm it is you" appears. Enter your
password and the current code from your authenticator app. The change then
goes ahead. If you cancel, nothing changes.

## Invite someone

1. Choose **Invite someone**.
2. Enter their **Email address**, for example `sam@example.org`.
3. Tick every role they need. Each role shows what it allows.
4. Choose **Send invitation**.

The page says the invitation is sent and works for 7 days. The person opens
the link in the email, creates an account or signs in with the same email
address, sets up an authenticator app and accepts. Until then the invitation
stays under **Invitations waiting**. If they are signed in at another
organisation, or as somebody else, the page says so and offers to sign out
first. To cancel an invitation, choose the revoke button on its row and
confirm.

If the 7 days pass and they have not joined, the invitation shows when it ran
out. Invite them again, or revoke it to take it off the page.

An invitation ends early if whoever sent it leaves the team, is suspended or
can no longer manage it. It then shows as ended, and you can invite the person
again. Before you make such a change, the page names the invitations that end
with it.

Somebody who already uses your portal, such as a trustee or a past applicant,
can be invited at the address they use there. They keep their portal access and
gain the roles you tick.

If the person is already on the team, the page tells you so.

## What each role can do

A person can hold more than one role. Their permissions are the roles added
together. The table uses the shipped names. An administrator can rename any
role under **Settings**, then
[**Wording**](settings-and-theme.md#use-your-own-words); a role keeps its
permissions whatever it is called.

The menu shows somebody a tool only when they can open a page in it, and its
link leads to the first page they may read.

| Role                  | What it lets someone do                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administrator         | Change settings, switch modules, manage the team, read the audit log, download the 360Giving file and the warehouse snapshot, and save publisher details. It does not let someone read applications, record decisions or release them |
| Programme manager     | Set up programmes and rounds, read, triage and export applications, make board packs, assign reviewers, record decisions and release them, make adjustments, help applicants apply, and manage records of organisations and people    |
| Reviewer              | Score the applications assigned to them. Reviews are blind, so a reviewer never sees applicant names                                                                                                                                  |
| Due diligence officer | Run and read checks on organisations before an award. Needs the Due Diligence module to be on                                                                                                                                         |
| Data protection lead  | Answer requests about personal data, including exports, erasures and equality monitoring answers, and record breaches. Needs the Data Protection module to be on. Never give it to someone who assesses or decides on applications    |
| Analyst               | Build and read reports, which need the Reporting module to be on, and see how live grants are doing without opening an application                                                                                                    |
| Case worker           | Take in referrals and work on the cases they are on. Needs Case Management to be on, like the next two                                                                                                                                |
| Case manager          | The same, and decide referrals, say who is on a case, copy or erase one, and see the figures                                                                                                                                          |
| Safeguarding lead     | Read the cases they are on, restrict one, open one in an emergency for an hour, and check others' emergencies                                                                                                                         |
| Bid manager           | Keep funders and funds, write bids and keep answers to use again. Needs the Bid Manager module to be on                                                                                                                               |
| Sign off bids         | Read bids, and sign them off or turn them back. Nobody signs off a bid they put forward. Needs the Bid Manager module to be on                                                                                                        |

The first three are the roles most funders use. The rest matter only when
their module is on. [Case Management](case-management.md#who-can-do-what) says
more about its three.

Applicants are not invited here. They create their own accounts in the
applicant portal and hold the **Applicant** role, which only works there.

### A common trap

Administrators run the account. They do not decide grants. If you want one
person to run the account and release decisions, give them both the
**Administrator** and **Programme manager** roles.

## Change what a role can do, or make your own

From **Team**, choose **Change what roles can do, or add your own** to open
**Roles**. Each role lists its permissions and how many people hold it,
counting invitations.

- **Your own roles** are roles your funder made. To make one, choose **Make a
  role**, give it a **Name**, optionally say what it is for, tick the
  permissions it gives and choose **Make role**. It then appears in the role
  choices on **Team**. A finance officer who reads applications but never
  scores them is a typical example. It cannot have the name of another role,
  shipped or your own, or a name you gave a role under **Wording**.
  [What goes with what](#what-goes-with-what) says which permissions to tick
  together.
- **Shipped roles** come with Fairfold. Choose **Change** to tick a different
  set of permissions. Everyone who holds the role gets the change at once. A
  changed role says so, and **Put back as shipped** undoes your change.
- **Roles that stay as shipped** are the Administrator and the Data
  protection lead. Nobody can change them, because they guard the team and
  personal data.

Only the permissions some shipped role other than those two gives can go in a
role, so nobody can build a second administrator. You can remove one of your
own roles only when nobody holds it and no invitation waiting names it:
change those people's roles first. To rename a shipped role, use **Wording**
under **Settings** as above. Every change asks you to confirm it is you, and
writes "Role created", "Role changed" or "Role removed" in the audit log.

### What goes with what

The permissions are grouped by tool. In each group, the ones that open the tool
come first. Tools you have switched off are together at the end, under **Tools
that are switched off**. Their permissions do nothing until you switch the tool
on, and a role keeps them meanwhile.

Most permissions need another to be of use. When you tick one that needs
something the role does not have, a line under it says what. Fairfold does not
tick it for you, and you can save the role without it, because a person can
have the other from a second role.

- To work in a tool, a person needs the permission that opens it. For example,
  **Record decisions on applications** needs **View applications**.
- To approve anything, a person needs two: the one for that thing, such as
  **Approve payment runs**, and **Approve or reject requests**. This is the
  same for bank details, writing off money owed, moves between budgets,
  purchases, expense claims, variations, stage moves, the case for a programme,
  bids, membership applications and awards that need approval. They also need
  the one that opens the tool.

**Approvals** under **Settings** says when too few people can approve
something. It counts only people who have both.

## Change someone's role

1. Find the person in **Members** and choose **Change roles for** their name.
2. Tick the roles they should have. They need at least one.
3. Choose **Save roles**.

Saving a change signs them out, whether you add a role or take one away, and
they lose anything they have not saved. Tell them first. They can sign in again
straight away, with the new roles. This is on purpose: a new role starts with a
fresh sign-in, including the code from their authenticator app. Changing your
own roles does not sign you out, and nor does changing what a role can do.

The page says "Roles changed for" their name, followed by the new roles.

## Suspend someone

Suspending stops a person signing in without removing them.

1. Choose **Suspend for** their name.
2. The page asks "Suspend" and their name with a question mark. Choose the
   button with their name to confirm.

They are signed out now and cannot sign in again until you reinstate them. To
let them back, choose **Reinstate for** their name.

This is about the staff console. Somebody who also uses your portal, as an
applicant or a trustee, keeps that and can go on using it. The same is true
when you remove someone.

## Remove someone

1. Choose **Remove for** their name.
2. Confirm. They are signed out now and lose their access.

Events they caused stay in the [audit log](audit-log.md). To bring them back,
invite them again. They get the roles you tick then, not the staff roles they
had before.

## What the software will not let you do

- You cannot suspend or remove yourself. Ask another administrator.
- You can add roles to your own, such as Programme manager if you run grant
  rounds as well as the team: choose **Change roles for yourself** on your
  own row. You cannot take away your own way to manage the team; another
  administrator can.
- The team must always have at least one active administrator. The page
  refuses a change that would leave none.

## Password and authenticator app resets

You cannot reset another person's password or authenticator app. The team
screens only change who belongs to the team and what roles they hold. If
someone has lost their authenticator app, ask the operator.

To manage your own password and authenticator app, see
[Account security](account-security.md).

## Every change is recorded

Invitations, role changes, suspensions, reinstatements and removals each write
an event in the [audit log](audit-log.md), such as "Membership suspended" or
"Invitation sent".

## If you cannot see Team

Anyone without the **Administrator** role sees "You cannot manage the team".
