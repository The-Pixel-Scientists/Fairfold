# Find and read records

Use this guide to find an organisation or a person and read everything CRM
shows about them. You need the right "Search and view contacts and their
timelines", and CRM must be switched on for your funder. If it is off, or you
lack the right, the pages answer "not found".

## Find a record

1. Choose **Records** in the CRM section. The page is titled "Organisations
   and people".
2. In **Search**, enter a name, an email address or a charity or company
   number. Enter at least 2 characters.
3. Optionally choose a **Kind** (organisations or people), a **Status**
   (Active, Archived, Merged, Erased or any) and an **Identifier** (Any,
   Verified, Unverified or No identifier).
4. Choose **Search records**.

The page says how many results it found, such as "12 results" or "50 or more
results". Choose **Show more results** to read on. A search reads at most 1,000
results. If you reach that, narrow your search.

Each row shows the name (a link), the kind, the status and, for an
organisation, whether its identifier is verified. A person shows a dash in the
identifier column.

Search starts with active records. A merged record's result points to the
record it became. An erased person shows as "Erased person".

### Your search stays private

The words you type are sent with the request and nowhere else. They are never
put in the address, the page title, the browser history, local storage, the
audit log or the server log. A search cannot be shared as a link.

If you open a record and go back, the page remembers your results and your place
in the list, in memory only. A new search or a reload clears them.

## Read an organisation

Choose a name to open it. The page shows:

- **Details**: legal form, registered address and website.
- **Identifiers**: the register, the number and whether it is **Verified** or
  **Unverified**. See [Verify an identifier](verification.md).
- **Contacts**: the people who are a current contact for the organisation, with
  their email addresses. Choose a name to open the person.
- **Relationships**: the people and organisations linked to it, such as its
  trustees or partners, with their dates. See [Relationships](relationships.md).
- **Lists**: the lists the organisation is on, if any.
- **Value history**: how its details have changed, newest first, with the time,
  the detail, the value before and after, and "A member of staff" or "The
  system". Choose **Show more changes** to read on. Only members who may edit
  records see this section.
- **Timeline**: what has happened with the record, newest first.

An archived organisation shows an "Archived" tag.

## Read a person

A person's page shows **Details** (email address and phone number), **Contact
for** (the organisations they are a contact for), **Relationships**, **Lists**,
**Value history** and **Timeline**.

An erased person's page says "This person's details have been erased, so only
their status is kept."

## Read a timeline

The timeline lists each item with when it happened, what happened, which tool it
came from and any details. Notes, calls, meetings and emails that staff record
appear here. So do two things CRM learns from Grants while CRM is on:

- Application submitted
- Decision released

A decision appears only after it is released. A decision that is not released
never reaches the timeline. Where you may read applications, each of the two
names the programme and round it was to, a decision says its outcome in your
organisation's own word for it, and both have an **Open the application** link.
Anybody else sees only that it happened and when. The timeline holds a
reference, not a copy: what an item is about is read from Grants each time, so
it is not shown while Grants is switched off.

Choose **Show more of the timeline** to read on.

### Add a note, call or meeting

You need the right "Add organisations and people, record interactions and external references", and the
record must be active.

1. On the record's **Timeline**, choose **Add a note, call or meeting**.
2. Choose what it was: a note, a call, a meeting or an email.
3. Check **When it happened**. It starts at now, in your funder's time zone,
   and cannot be in the future.
4. Write **What happened**, up to 2,000 characters. Colleagues who can open the
   record will read it.
5. Choose **Save to the timeline**.

The item goes to the top of the timeline straight away, marked as from CRM.
Items cannot be changed or removed once saved, and they move with the record if
it is merged.

## Add an organisation or a person

You need the right "Add organisations and people, record interactions and
external references". A programme manager holds it. To add many at once, use
**Import records** instead.

1. On **Organisations and people**, choose **Add an organisation** or **Add a
   person**.
2. Fill in the details. An organisation needs its name, legal form and
   registered address. A person needs their given name, family name and email
   address.
3. Choose **Add the organisation** or **Add the person**.

Before anything is added, CRM looks for records like the new one: the same
email address, the same number, or a similar name. If it finds any, it lists
them with the reason, strongest first, and adds nothing yet. Open one to check
it. If none of them is the one you are adding, choose **Add the organisation
anyway** or **Add the person anyway**. If you change a detail, CRM checks again.

The new record opens once it is added, and its value history shows who added
it. Looking at the list of similar records is recorded as a sensitive read when
it holds a person.

## Follow a merged record

If you open the address of a record that was merged, CRM takes you to the record
it became and says "This record was merged".

## Edit a record

You need the right "Edit organisations and people, verify identifiers and
record relationships". A programme manager holds it. Without it, the buttons
below do not show.

### Change an organisation's details

1. Open the organisation and choose **Change details** on the **Details**
   panel.
2. Change the **Name**, **Legal form**, **Registered address** (address lines,
   town or city, postcode and country) or **Website**. A website starts with
   `https://`, like `https://example.org`.
3. Choose **Save changes**. The page says "Details saved."

Choose **Cancel** to leave without saving.

### Change a person's details

Open the person and choose **Change details**. You can change their **First
name**, **Last name** and **Phone number**. You can also correct their **Email
address** while they have no account, and the old one stays in the value history.
Once they have an account they sign in with it, so only they can change it.

### Add an identifier

1. On the organisation, choose **Add identifier** on the **Identifiers** panel.
   It shows while the organisation has fewer than five.
2. Choose the **Register**. Each register can be used once, so one already on
   the record is not offered. For a number on another country's register,
   choose **A register outside the UK** and enter its **Register code** from
   org-id.guide, such as `US-EIN`.
3. Enter the **Number** as the register shows it, and choose **Add
   identifier**.

A new identifier starts as **Unverified**.

### Verify or remove an identifier

An unverified identifier has two buttons:

- **Verify** asks you to confirm you found the number on its register and that
  it belongs to this organisation. Choose **Yes, I checked it**. See
  [Verify an identifier](verification.md) for how to check.
- **Remove** takes the number off the record. Choose **Remove it**. The change
  stays in the record's history.

A verified identifier has neither button. It is a checked fact.

### Add or remove a contact

The **Contacts** panel has **Add a contact**, and **Remove access** beside each
contact. A contact can act for the organisation in the applicant portal. See
[Contacts who act for an organisation](relationships.md#contacts-who-act-for-an-organisation).

### Add a relationship

The **Relationships** panel records trustees, staff, partners, networks and
more, with dates. See [Relationships](relationships.md).

### What an edit records

Every change writes an audit event naming the member and the fields that
changed, never their values. It also adds a row to the record's **Value
history**.

## What is recorded when you read

These reads are recorded as sensitive reads: opening an organisation or a
person, opening a timeline, a search page or a page of possible duplicates that
holds a person, a merge preview, and a page of import rows. The audit event
holds ids only: no name, email address, search term or cell.

An organisation's page is recorded as well as a person's, because it shows its
contacts' names and email addresses.
