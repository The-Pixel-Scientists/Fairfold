# Retention and subject access

This page covers three things: how long Fairfold keeps data, how to
answer a subject access request, and how to erase a person's data. You need the
**Administrator** role. The screens are under **Settings**, in **Data
retention** and **Subject access and erasure**. You only see a section if you
hold its permission.

Each change asks you to confirm it is you first. If you signed in more than
five minutes ago, a box titled "Confirm it is you" asks for your password and
the current code from your authenticator app.

## How long data is kept

Every field the software stores is registered with a sensitivity and a
retention rule. The rule says how long the data is kept and what happens at the
end.

- **Audit events** are kept for at least 12 months. This is a platform minimum.
  No funder can set it lower, and only a software release can change it.
- Most other data follows a fixed rule set by the software. You cannot change
  it.
- **Bank details** you no longer pay to are deleted seven years after the last
  payment that used them, or a year after they were replaced or stopped if none
  did. The payment itself stays. The details you pay somebody to now stay for as
  long as you do, and so do those of somebody on a
  [legal hold](../../modules/privacy/docs/legal-holds.md).
- **Due Diligence** keeps officers' and trustees' names for 12 months after the
  register lookup that found them. Lookups, sanctions screening, the decisions
  on possible matches, risk ratings and entered incomes are kept for 6 years.
  Anything about somebody on a legal hold stays until it is lifted.
- **References for grant applicants** are deleted a year after the applicant is
  told the decision, with the referee's name and address and everyone the
  applicant named. The year runs from the day they withdrew if they did, or from
  the day the round closed if they never sent the application. You can change
  that period. A request nobody answered goes 90 days after its link stopped
  working. References stay while the applicant is on a legal hold, and while an
  application has no decision they have been told.
- **Emergency access** to a restricted case is kept as long as the audit log
  is: who opened it, why, and what the person who checked it said.
- A few kinds of data have a period you can change.
- Volunteers and Membership each have a time of their own, set in years in that
  tool. See how long records are kept in
  [Volunteers](volunteers.md#how-long-records-are-kept) and
  [Membership](membership.md#how-long-records-are-kept).

### Change a retention period

1. Choose **Settings**, then **Data retention**.
2. Find the kind of data. The table shows **Kept for**, the **Platform
   minimum**, the **Default** and **Set by** (your funder, or the default).
3. Choose **Change period** on its row.
4. Under **Days to keep**, enter a whole number of days.
5. Choose **Save period**.

The page says the period is saved. The kinds with a changeable period are the
audit log (minimum 365 days), contact import rows (minimum 30 days), contact
import jobs (minimum 90 days), references for grant applicants (kept for 365
days, with a minimum of 90), rights requests and lifted legal holds, and data
breaches (both kept for 2,190 days, six years, with a minimum of 365). You can make a period longer or shorter, but
never shorter than its platform minimum. The longest you can enter is 36,500
days.

What happens next:

- A nightly job, at about 03:30 UK time, deletes or anonymises data past its
  period and records what it did.
- A shorter period applies from the next nightly run. Data past the new period
  is then removed, and cannot be brought back.
- A changed audit log period applies only to events recorded after the change.

The change is recorded in the audit log and the configuration history.

You are responsible for what you tell people about retention. Write your own
retention policy and check it matches these settings.

## When a person asks for their data

A person can ask what you hold about them. This is a subject access request.
There is a legal deadline, so act the day it arrives. The screens gather the
data. You decide what to send.

1. Write down who asked, what they asked for, and the date you received it.
2. Check who is asking. Do not release anything to someone you have not
   checked.
3. Choose **Settings**, then **Subject access and erasure**.
4. Under **Name or email address**, search for the person and choose their
   name.
5. If the page says "They may have another record with you", open each one it
   names. See [One person, two records](#one-person-two-records).
6. Under **Subject access export**, choose **Create subject access export**.
7. Confirm it is you if asked. The next page says the export is waiting to
   start, then being made. It updates by itself and usually takes a few minutes.
8. When the page says "Your export is ready", choose **Download as a Word
   document**.
9. Read it before you send it, and take out what the person should not have.
   It may name other people.
10. Look at what the export leaves out (below), and add what the person should
    have.
11. Keep a record of what you sent and when.

The export holds what your funder stores about the person in every tool,
including tools that are switched off, except for the list below. The Word
document sets it out tool by tool, with each question the person was asked
beside what they answered.

The export leaves these out, because each needs a person to read it first.
Nothing in the export says whether any exist, so look each time:

- References other people gave about the person. Read them on the application,
  under its references, and decide whether to add them.
- Reviewers' scores and comments, and staff notes on an application.
- Anything in Case Management. The people working on each case are asked to
  release a copy or withhold it, and tell you which.
- Equality monitoring answers, which the data protection lead provides
  separately. The document says so.
- For a grant made to an organisation: its agreement, payment schedule,
  conditions and budget, which are about the organisation. For a grant made to
  a person in their own name these are about the person, and the export does
  not hold them yet, so add them from the grant's page.

**Download for a computer (JSON)** is the same data for another system to read,
which is what a portability request asks for. Bank details in
Payments are sealed, so the export shows the last four digits of the account
and says the rest is held. If the person asks for them, someone who may
manage bank details can show them in Payments. It may hold sensitive
and special category data, so handle it securely.

Who can do what:

- On this page, only the **Administrator** role can create an export. The
  **Data protection lead** role can too, from a request in Data Protection.
  Creating one needs step-up.
- Only the person who created the export can download it.
- The file is deleted after 7 days. The page then says the export has been
  deleted. Find the person and create a new one.
- If the export fails, the page says no file was made. Create it again.

If you use [Data Protection](../../modules/privacy/docs/rights-requests.md), log
the request there and start the export from it: that keeps your record. The
person can also send it themselves from the applicant portal, and you can hand
them the checked file there. Without that tool, your own notes are the record.

## One person, two records

An export or an erasure works from one record, and any merged into it. It does
not go by email address, because two people can share a mailbox. So before
either, the page names other records in use that have:

- the same email address as the person, or as a record merged into theirs;
- the same given and family names, whatever the address. A record holds one
  email address, so this is how somebody who has used two is found.

Somebody who used another name and another address is not found this way.
Ask the person what else they may have used, and search for it.

If a record is theirs, [merge the two](../../modules/crm/docs/duplicates-and-merging.md)
first, or export or erase both. If both have a sign-in they cannot be merged, so
do each. If it is somebody else, leave it: nothing is done to a record for being
named here.

## When a person asks you to erase their data

Erasure removes or anonymises a person's personal data in every tool.
**It cannot be undone.** Check the request first, including who is asking and
whether you must keep some of the data.

1. Choose **Settings**, then **Subject access and erasure**.
2. Search for the person and choose their name.
3. Under **Erasure**, choose the button to continue. The next page lists what
   will happen, what the law says to keep, any other record that may be
   [theirs](#one-person-two-records), and any request about their data
   that they are still waiting for you to answer. Answer those first: you can't
   once their data is gone.
4. Under **Why is this data being erased?**, choose **The person asked for
   their data to be erased** or **Your funder has decided to erase it**.
5. If the page lists grants the person is the contact for, agree who takes each
   one over. A colleague who works on the grant can be made its applicant on the
   grant's page. If nobody else works on it, ask the person to invite a colleague
   in the portal. Do this first: once the person is erased, nobody can take their
   place on the grant.
6. Tick **I understand this cannot be undone**.
7. Choose the button to erase. Confirm it is you if asked.

The next page says the erasure is waiting to start or running, and updates by itself.
When it finishes it says "The personal data is erased" and lists the rows
changed in each table. If it does not finish, the page says nothing was erased.

What happens:

- Their personal data is removed or anonymised in every tool, including tools
  that are switched off.
- If they could sign in to the portal, that ends when you ask for the erasure.
  They are signed out of your organisation and of no other. Signing in again
  later starts them afresh, with none of what was erased.
- Every email kept in CRM that they are in is emptied for everyone, even one
  they were only copied in on: what it said, who it was between and its
  attachments. When it was sent and the records it was on are kept. Emails are
  left as they are where the person works, or worked, for your organisation.
- Their record is kept but marked as erased.
- Applications, scores, decisions and the audit trail are kept, with ids and
  codes only. No outcome changes. The audit trail is a true record, so it keeps
  the ids of who did what. It does not keep the erased person's details.
- In Payments, every set of bank details no payment used is deleted. Bank
  details a payment went to are kept, with the payment, as the record of where
  the money went: the law expects that record for at least 6 years, and
  Fairfold keeps payments for 7. With the person erased, they name nobody.
- If they have requests open in Data Protection, the erasure is recorded on each
  one. Close them there.
- If Data Protection holds a [legal hold](../../modules/privacy/docs/legal-holds.md)
  on the person, the erasure is refused until somebody lifts it.
- The erasure is recorded. If the operator restores a backup, the restore
  re-applies the erasure, so the data does not come back.

On this page, only the **Administrator** role can erase. The **Data protection
lead** role can too, from an erasure request in Data Protection. Starting an
erasure needs step-up.

## What the operator must do

The operator runs the nightly retention job and the backups. Older backups may
still hold erased data until they expire. Tell people this if they ask. The
operator restores from backup by the [restore runbook](../runbooks/restore.md),
which re-applies erasures.
