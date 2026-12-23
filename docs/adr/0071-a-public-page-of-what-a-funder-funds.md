# ADR 0071: A public page of what a funder funds, and pictures in stories

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

A funder has released awards in Grants and published stories in Communications,
and nowhere of its own to show either (#400). Anyone may read such a page,
with no account, so a mistake on it cannot be taken back. Three things make it
harder than a list:

- An award can be to a person, and a public list of who was given money for
  hardship or a fellowship harms them.
- Some organisations must not be listed: a refuge, or a group whose funding is
  announced on a set day.
- A photograph of a person is personal data, and somebody who agreed to be
  quoted has not agreed to be pictured. A photograph also carries hidden
  details, such as where and when it was taken.

The reads need no session, so they go by the rules of
[ADR 0019](0019-tenant-addresses-public-pages-and-theming.md) and
[ADR 0035](0035-embeds-and-custom-domains.md).

## Options considered

What the page is made from:

1. **A page staff write and lay out.** A website builder. Every figure on it
   is typed again, and is wrong by the next round.
2. **A page made from the records**, with the funder's own heading and
   introduction, and switches for what it shows.

Which awards are on it:

3. **Staff choose each award to publish.** Safe, and a funder with 600 awards
   never finishes.
4. **Every released award, and staff keep some off.** Awards to people are off
   until the funder says otherwise, and are never named.

How a picture is agreed to:

5. **The story's consent covers its pictures.**
6. **A separate question, recorded with the consent,** and each picture says
   who can be recognised in it.

## Decision

Options 2, 4 and 6.

### What the page shows

- Nothing until somebody with `engage.page.manage` saves its words and then
  publishes it. Publishing is a separate step, after a list of every award it
  would show.
- An award is a decision to accept that has been released, whose offer has not
  been taken back, since the start date the funder sets. It shows the
  organisation's name, the programme, the round, the day it was released and,
  if the funder chooses, the amount. Nothing else about an application is
  read.
- **A person is never named.** Awards to people are left out unless the funder
  switches them on, and then read "An individual". A search does not find
  them.
- Staff can keep an award off with a reason. The reason can itself be
  confidential, so it is in that row and the console, and never in the audit
  log or the public answer. The award leaves the page's totals too.
- A story is the words staff published, and only while everyone in it has
  consent that holds and is still on the shared record.

### The public reads

| Function | Gives | Its owner reads |
| --- | --- | --- |
| `engage.public_funding(slug, programme_id, year, search, skip)` | The page's words, 20 awards at a time and the totals | The page's settings, and the columns above of released decisions, applications, rounds, programmes and organisations' names |
| `engage.public_stories(slug, story_id, skip)` | Published stories, 12 at a time or one | Published stories, their consents' state, and their pictures' words |
| `engage.public_story_picture(slug, story_id, picture_id)` | Which stored file to send | The same, and whether the file is clean |

Each finds the tenant from the slug inside itself and has its own `NOLOGIN`
owner. The API has `EXECUTE` and nothing more. An unknown funder, a suspended
one and one with Communications off give the same "not found". A page that is
not published says so, because the portal's front page asks before it links to
it.

A browser may keep these answers for five minutes (`Cache-Control: max-age=300`
with an `ETag`), as it may the funder's name and logo. They are counted against
the same limit for one address. So a story taken down can be read for up to
five more minutes by somebody who had just read it, and the console says so.

### Pictures

- A JPEG or PNG, no more than 3 MB, six to a story. The browser makes a large
  photograph smaller first. The server checks what the file is, removes
  hidden details (EXIF, GPS, comments and embedded thumbnails) and scans it
  before it is stored. A picture it cannot clean is refused.
- **What it shows, in words, is required**, and the database refuses a picture
  without it. A caption and a credit are optional.
- Staff say why the funder may use it: its own, the owner said yes, or an open
  licence.
- Staff say whether anyone can be recognised. If so they choose each person
  from the story's consents, and only somebody who agreed to their picture can
  be chosen. The database refuses to publish a story with a picture of anyone
  who did not. A person's consent cannot be removed while a picture names it,
  or the picture would go on showing them with no record of it. Whether a face can be recognised is for a person to judge:
  Fairfold does not look for faces.
- Pictures are added and changed while the story is a draft. Taking one away
  is allowed at any time, deletes its file, and leaves the row that says what
  was published.
- When a story comes down, for any reason, its pictures' files go with it.
- The public route sends a file that was clean at its last scan, and checks its
  bytes against the hash taken then. It does not scan again when the scanner
  has newer signatures, as a member's download does
  ([ADR 0030](0030-files-and-reverse-proxy.md)), because it has no tenant to
  record a verdict in. A member who opens the story in the console has its
  pictures scanned again, and one that fails stops being sent to anybody. What
  is stored is a picture whose structure the server has checked and whose
  hidden parts it has removed, which leaves little for a later signature to
  find.

### Erasure

Erasing a person clears the words of every story they are in, takes a published
one down, deletes the pictures they are in, and clears what those pictures said
and who took them. A draft loses those pictures altogether, so that it can be
written again and published without the person. Another person's part in the same story goes too: words
about two people cannot be half cleared. The consent rows stay, with no name,
as the record that consent was held. `engage.erase_subject(party_id)` does it,
for a party already erased in this tenant, with its own owner role.

## Consequences

- The page is right as soon as a decision is released or an offer is taken
  back, with nobody updating it.
- Anything on it can be copied, archived and indexed by a search engine before
  staff take it down. The publish step says so, and Fairfold cannot call it
  back.
- A funder with awards made before it used Fairfold sees them only if they were
  brought in as decisions.
- An organisation of one person, or one named after somebody, is listed as an
  organisation. Staff keep it off if they need to.
- Amounts are the amounts awarded, not what has been paid, and are never
  converted between currencies.
- An open data file is a separate thing, and has been since the
  [360Giving export](../admin/publishing-360giving.md). Keeping an award off
  this page does not take it out of that file.
