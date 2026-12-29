# ADR 0132: Who else funds an organisation

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

A funder deciding on a grant, or looking after one, asks who else supports the
organisation (issue 877). Funding Map already loads what other funders publish
([ADR 0086](0086-open-grants-data-and-places.md)), and the shared record of
organisations already holds charity and company numbers.

What makes it hard:

- Funders name a recipient in several ways: an id made from a charity number, an
  id of their own with the number in a field beside it, or a name alone.
- Two charities can have the same name. Money shown against the wrong one could
  sway a decision.
- The whole UK set is over a million grants, and row-level security lets an
  index serve only a plain comparison of a stored column.

## Options considered

1. **Ask a service on the internet** about each organisation as its page opens.
   No disk space, but it tells somebody else who is applying to whom, and a
   self-hosted install would depend on it.
2. **Match in the browser or as a page is asked for,** reading the names and
   numbers out of each grant. Nothing new to store, and seconds for each page.
3. **Work out each recipient's numbers and plain name as the file is read,**
   store them beside the grant with an index each, and compare on our own server.

And for a name with no number:

4. **Count close names, with a score for how sure we are.** Shows more, and
   some of it is wrong in a way nobody can see.
5. **Suggest exact names, and count one only when a person says so.**

## Decision

Options 3 and 5.

### Matching

- `atlas.open_grant` gains three columns: the recipient's charity number and
  company number as their registers write them, and its name without case,
  punctuation, a leading "The" or endings such as "Limited". A grant to a person
  has none of them, and the table refuses one that does.
- A grant is the organisation's if its id, charity number or company number is
  one on the organisation's record. That is all that counts without a person.
- A recipient with the same plain name is a suggestion, shown with its funders,
  years, places and any number, and is in no figure. **Yes** counts it, **No**
  keeps it from being suggested, and either can be undone.
- An answer is about how the recipient was published, not about one grant, so it
  outlives each morning's load. Where the id or number is one nobody else could
  use, that is what is remembered. Otherwise it is the name too.
- Answers are the workspace's own, in `atlas.recipient_match`. They move with
  the organisation in a merge.

### Showing it

- In CRM, beside an application, and on a page of its own under Funding Map.
  Only for a member who may use Funding Map and see that organisation.
- Every place says that only funders who publish are here, when the data was
  loaded, and each source's credit and licence. The CSV has them too.
- The workspace's own published grants are left out and said to be. If a funder
  has the workspace's own name and no one has said which funder it is, the page
  asks.
- With no source loaded the panel is not shown. Funding Map's first page tells
  its administrator where a source is set.
- It is never used to score, sort or filter applications. A funder may see it as
  a good sign or a bad one, and that is for people to weigh.

## Consequences

- The three indexes add about 40 MB for 1.3 million grants. The largest
  recipient in a made-up set of that size, with 7,724 grants, took about 60
  milliseconds for each question asked of it, and an ordinary charity under one.
- A source loaded before this has none of the three columns, so each is read
  again in full the first morning after the upgrade.
- An organisation with no number on record gets only suggestions. The panel says
  so and points to the record.
- A charity that changed its number, such as one that became a charitable
  incorporated organisation, is found under the old one only through its name.
- Which funders support the same organisations across a whole programme is not
  built.
