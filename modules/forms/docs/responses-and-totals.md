# Responses and totals

Staff with the permission to view form responses read them under **Forms**,
by opening a form and choosing **Responses**.

## Read responses

The page shows filters, totals, a chart of when responses came in, the answers
at a glance, and a list of responses, the newest first. Choose **Show more responses** for older ones.

1. Use **Show** to choose **Received**, **Sent without the browser check** or
   **Marked as spam**.
2. Narrow the list with **How sent** (**Signed in**, **Anonymous** or **Either
   way**), **Version**, **From** and **To**. Days are in UK time. **Clear
   filters** resets them. Filters are kept in memory only, never in the
   address, because a filter can name people.
3. Choose a response's received time to open it.

A response shows when it was received, which version it answered, how it was
sent, its state, and the answers you may read.

## What staff can see

- Staff see each answer only if its **Who sees the answer** setting includes
  staff. The server decides this from the version the response was answered
  on. The screen does not fill in or guess an answer the server left out.
- Special category answers are always **Only in totals**, so staff never see
  them on a response. Neither do they see any other **Only in totals** answer.
- Files are never shown on a response.
- A response never shows the reference a person was given, any hash of it,
  the idempotency key, the browser check or anything about the person's
  network.
- A signed-in response says who sent it: their name and email address, with a
  link to their record for staff who can open CRM. The form tells people that
  these go with their answers. An anonymous response is linked to nobody.
- Somebody who shortlists for a job in Recruitment without names is not told
  who sent an answer to that job's form, here or in the download.
- The list shows no names. Open a response, or download them all.

Opening a response is a sensitive read and writes an audit event
(`forms.response.viewed`). The list itself does not.

## Follow up responses

Switch on **Follow up each response** in **Form settings** for enquiries,
registrations and anything else someone must act on. Each response then says
how far it has got, **New**, **In hand** or **Done**, and who has it.

1. Open a response. Under **Follow-up**, choose how far it has got and who has
   it, then **Save follow-up**. Only members who may read responses are
   offered.
2. Under **Notes**, write down what was said or done. Every member who may read
   the response sees its notes, with who wrote each and when. A note cannot be
   changed or removed.
3. Narrow the list with **Follow-up** and **Who has it**: yours, or nobody's.

[Home](../../../docs/admin/home.md) tells each member how many responses they
have to follow up, and tells members who may hand responses out how many nobody
has picked up. An administrator can rename the three steps under **Settings**,
**Wording**, in the group **Forms**.

A note is about the person who answered. Someone who signed in and asks for the
data held about them is given the notes too, so write what you would be content
for them to read. Notes are deleted with the response, and when the person is
erased.

## Hear about new responses

Under **Email me about new responses**, choose **As they arrive** (at
most one email every 15 minutes) or **Once a day, at 8am** in your
organisation's time zone. The choice is yours alone and is for that form. The
email says how many came in and links to them. It holds no answer. It stops if
you may no longer read responses, or the form is archived.

## Places and the waiting list

A form can take only so many responses, and can keep a waiting list once its
places are taken ([Publish a form](publishing.md)).

- People can still answer. The form says that the places are taken before they
  start, and afterwards that they are on the waiting list. Their receipt says
  the same, and leaves out your confirmation message until they have a place.
- They wait in the order they answered. While anybody waits, somebody new
  joins the end of the list, even when a place has come free.
- A place comes free when somebody gives it up, when you mark a response as
  spam or when you raise the number of places. Somebody gives up their own
  place from **Your answers** in the portal, or tells you and you choose **They
  gave up their place** on their response.
- Nobody is given a place without a person deciding. Home and the responses
  page say when a place is free. Choose **Show the waiting list**, open a
  response and choose **Give them a place**. They are emailed.

**Place** narrows the list to people with a place, on the waiting list or who
gave theirs up. An event in Communications counts only the people with a place
as registered. You cannot take the number of places off a form while anybody
is waiting.

You need the permission to mark form responses as spam to give a place or
take one back. The change is audited.

## Totals

The figures count the responses that match your filters: **Received**;
**Places taken**, how many there are, and how many people are waiting or gave
theirs up; **To follow up**, by how far they have got; **Signed in** and
**Anonymous**, where the form has had both; **Sent without the browser check**;
and **Marked as spam**, which no other figure counts.

**When responses came in** counts them by day, by week once they span more than
about six weeks, and by month past a year.

These counts are not rounded or hidden when they are small. Rules that hide
small counts apply to equality and monitoring reports in Reporting, not to this
page. If you need to avoid identifying someone from a small count, do not share
the page when a form has few responses.

## Answers at a glance

Each choice and yes or no question shows how many responses gave each answer,
and each number or amount shows its range, average, middle value and total.
Only answers staff may read are counted, so an **Only in totals** answer is
never here. Marking a response as spam takes it out.

**Compare by** splits every other question by the answers to one of them, such
as what each fund's grantees thought. Choose a question with a single answer: a
yes or no, or one choice. A group with fewer than five responses is held back,
and the page says how many were, because a handful of people tells you little
about a group and a lot about them.

**Download responses (CSV)** gives the same responses as a file, with how far
each has got and who has it where the form is followed up, who sent each one
where people signed in, and each person's place where it has a number of them.
It needs the permission to export form responses as well as the one to view them.

## Figures for Impact

If a question asks for one of your indicators in Impact, the page adds its
answers up and averages them, and somebody who may record results can record
either as a result. See [Ask for an indicator in a
survey](../../impact/docs/targets-and-results.md#ask-for-an-indicator-in-a-survey).
This shows only while Impact is on, and only to people who can see its
outcomes.

## How long responses are kept, and requests from respondents

A response is kept for the months set on the form (12 by default, at most 12
for a form anyone can answer). The database sets the end date when the
response is sent, and nobody can change it afterwards. See
[Publish a form](publishing.md).

Each night the platform's retention job deletes the responses whose date has
passed, with their answers, and records how many it deleted in the audit log.
Nobody needs to delete them by hand.

When a person asks for their data, they are given every response they made
after signing in, with its answers and the notes staff wrote about it. When
they are erased, their answers above internal sensitivity are cleared and those
notes are deleted. An anonymous respondent is found only by the reference they
were given, which is why the confirmation page asks them to keep it. See
[Retention and subject access](../../../docs/admin/retention-and-subject-access.md).

## Rules that apply

- Another funder's responses are never visible, to staff or in the API.
- Reading a response, marking and unmarking spam, following one up, giving a
  place or taking it back, adding a note and sending a response are audited. No audit event holds a note's words.
- Every response stays pinned to the form version it was answered on.
- Humans decide. Nothing marks, hides or removes a response without a named
  member of staff.
