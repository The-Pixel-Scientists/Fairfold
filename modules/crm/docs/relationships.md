# Relationships

A relationship joins a person or an organisation to an organisation: a
trustee, a member of staff, a partner, a member of a network. Use this guide to
record one with its dates, to end it, and to add kinds of your own.

Fairfold also keeps one link that does a job of its own: **Contact for**, which
lets a person act for an organisation in the applicant portal. See
[Contacts who act for an organisation](#contacts-who-act-for-an-organisation).
The **Relationships** panel does not give anyone access.

## Kinds of relationship

Fairfold ships seven kinds. Your funder can rename each one in
[its own words](../../../docs/admin/settings-and-theme.md#use-your-own-words),
and add kinds of its own.

| Kind                | Who can have it             | Meaning                                       |
| ------------------- | --------------------------- | --------------------------------------------- |
| Trustee             | A person                    | Sits on an organisation's board               |
| Staff member        | A person                    | Works for an organisation                     |
| Ambassador          | A person                    | Speaks for an organisation                    |
| Alumni              | A person                    | Was once part of or funded by an organisation |
| Partner             | An organisation             | Works in partnership with an organisation     |
| Parent organisation | An organisation             | Owns or runs another organisation             |
| Network member      | A person or an organisation | Belongs to a network or membership body       |

A relationship is always **with an organisation**. It shows on both records:
on a person's page as "Trustee of" a charity, and on the charity's page as
"Trustee".

## Read a record's relationships

Open an organisation or a person. The **Relationships** panel lists each link
with the record it joins (a link to open it), the kind, its dates and where it
stands now:

- **Current**: it has started, or has no start date, and has not ended.
- **Not started**: its start date is still to come.
- **Ended**: it has an end date that has passed.

Current links come first. Ended ones stay on the record, so you can see who
was a trustee and when.

You need the right "Search and view contacts and their timelines" to read the
panel.

## Add a relationship

You need the right "Add organisations and people, record interactions and external references". A
programme manager holds it.

1. Open the record the relationship starts from. To record a trustee, open the
   person. To record a partner, open one of the two organisations.
2. On the **Relationships** panel, choose **Add relationship**.
3. Choose the **Kind of relationship**. Only kinds that fit the record are
   offered: a person sees the kinds a person can have, an organisation the
   kinds an organisation can have.
4. Under **Organisation**, enter at least 2 characters of a name, or a charity
   or company number, and choose **Find**. Then choose the organisation from
   **Choose the organisation**.
5. Optionally enter when it **Started** and when it **Ended**. Leave the end
   empty if it goes on.
6. Choose **Add relationship**. The page says, for example, "Added: Trustee, Riverbank Community
   Garden."

What CRM refuses:

- the same open link twice: "This relationship is already recorded and has not
  ended. End it first, or change its dates.";
- a record joined to itself: "A record cannot have a relationship with itself.
  Choose another organisation.";
- an end date before the start date: "The end date must be the same as or after
  the start date.".

## End a relationship

On a link with no end date, choose **End**. CRM sets its end date to today and
the link shows as **Ended**. If its start date was still to come, the start
moves to today as well. The page says, for example, "Ended: Trustee, Riverbank
Community Garden."

Relationships are never deleted. An ended link stays on both records.

## Change a relationship's dates

Choose **Change dates** on the link. Enter when it **Started** and when it
**Ended**, then choose **Save dates**. Use it to put a wrong date right, to
record an end that was some time ago, or to open a link again by emptying its
end date. The dates change on both records.

If somebody else changed the link while you had it open, CRM says so before it
replaces anything.

## Add a kind of your own

1. On any **Relationships** panel, choose **Add a kind of your own**.
2. Enter a **Name** of 60 characters or fewer, such as "Volunteer" or
   "Founding member". It must not name a person.
3. Choose **Who can have it**: people, organisations, or both.
4. Choose **Add kind**. The page says "Kind added: Volunteer." The kind is offered on every
   record from then on.

A name already in use is refused: "There is already a kind of relationship with
this name. Choose a different name."

To stop offering one of your own kinds, choose **Stop offering a kind** on any
**Relationships** panel, choose the kind, then **Stop offering it**. Links of
that kind stay. Nobody can choose it for a new one, and it cannot be brought
back, though you can add a kind with the same name. Fairfold's seven kinds
cannot be removed, only renamed.

## Find records by relationship

A segment can filter on **Relationship**, with "has" or "does not have" and a
kind, such as everyone who has a current **Trustee** link. See
[Lists and segments](lists-and-segments.md#save-a-segment). Only current links
count.

## What is recorded

| Action                        | Audit event                      |
| ----------------------------- | -------------------------------- |
| Add a relationship            | `crm.relationship.added`         |
| End one or change its dates   | `crm.relationship.dates_changed` |
| Add a kind of your own        | `crm.relationship_kind.added`    |
| Stop offering one of your own | `crm.relationship_kind.archived` |

Each names the member and holds ids, the kind and the dates. None holds a name.

## Contacts who act for an organisation

**Contact for** joins a person to an organisation they speak for. It is kept by
the shared record, not by CRM. Adding or removing one needs the right "Edit
organisations and people, verify identifiers and record relationships". The
organisation's page lists these people under **Contacts**, and a person's page
lists the organisations under **Contact for**.

### What a contact link controls

A person who is a **current** contact for an organisation can act for it in the
applicant portal. They can read and change its details there.

- "Current" means the relationship has no end date.
- The portal checks this against the live relationships, so a change takes
  effect on the next request. Nothing is cached in the person's session.
- The person who creates an organisation in the portal becomes its contact.

### Add a person as a contact

1. Open the organisation and choose **Add a contact** on the **Contacts**
   panel. It shows while the organisation is active.
2. Under **Person**, enter at least 2 characters of a name or an email address
   and choose **Find**. Then choose the person from **Choose the person**. People
   who are already contacts are not offered. If no one matches, add the person
   first.
3. Optionally enter **Contact since**.
4. Choose **Add contact**. The page says, for example, "Sam Patel can now act
   for this organisation in the portal." The person appears under **Contacts**.

Adding a person who is already a current contact changes nothing. A merged or
erased record cannot be changed: "This record has been merged into another or
erased, so it can't be changed. Open the record it was merged into."

The API route is "Add a person to an organisation, such as its contact".

### Remove a contact's access

1. On the **Contacts** panel, choose **Remove access** beside the person.
2. CRM asks first: the person will no longer be able to act for the
   organisation in the applicant portal, and this happens straight away.
   Choose **Remove access**.
3. The page says, for example, "Sam Patel can no longer act for this
   organisation in the portal." The person leaves **Contacts**. The link stays
   in the record's history with today's date as its end.

The API route is "End a relationship on a date; it is kept, never deleted".
Through the API, know that:

- The end date must be the same as or after the start date: "Enter an end date
  that is the same as or after the start date."
- A relationship that has ended cannot be ended again: "This relationship has
  already ended."
- **Any end date ends the person's access at once.** Even a date in the future
  counts as ended now. Do not set a future date to schedule the end.

### What is recorded for a contact link

Adding a contact link writes the audit event `party.relationship.created`.
Ending one writes `party.relationship.ended`. Each names the member. Contact
links are never deleted.

## Relationships and merging

The full rules are in
[Duplicates and merging](duplicates-and-merging.md#what-a-merge-does).

- Relationships recorded on the **Relationships** panel move to the record you
  keep. Two exceptions stay on the record you merge away: a link that would
  join the kept record to itself, and an open link the kept record already has
  with the same organisation and kind.
- Merging two organisations ends every current contact link on the organisation
  you merge away. They are not carried to the one you keep, because each would
  gain access to the other organisation's records. Add the people again by hand
  if they should be contacts.
- Merging two people ends the links of the person you merge away. They are
  carried to the person you keep only when neither person has an account.
