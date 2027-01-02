# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- The history of an event or a story shows who or what was taken off it: a
  person's place, a consent or a picture.

## v1.2.3

### Fixed

- A mailing, event, story or template keeps what it said before a change, and a
  template has a history.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: an event's attendees, a story's pictures and the
  mailing service's key.
- The tabs leave out the pages somebody may not read.

## v1.2.2

- Somebody archived or deleted in Mailchimp, where it can't say whether they had
  unsubscribed first, gets no mailing from Fairfold on that subject either, until
  they agree again or are subscribed there again (#1033).

## v1.2.0

- A link to the funder's own Mailchimp account. Lists and segments go there as
  tags, for the people who agreed to one purpose, and unsubscribes and erasures
  cross both ways. A practice service tries it out with nothing sent (migration
  0565, ADR 0131, #879, [guide](../../docs/admin/mailing-service.md)).
- The files of coming events, past events and who came are named for what is in
  them, and give times where the organisation is.

## Up to v1.1.2

- The way between mailings, events, stories, templates and the public page is a
  row of tabs under the title.
- A public page of what the funder funds, on the portal: released awards and
  published stories, set up and published by staff, who can keep an award off
  it (migration 0436, ADR 0071).
- Pictures in stories, each with the words that say what it shows, why the
  funder may use it, and the consent of everybody who can be recognised.
- What needs doing and the emails sent each month on the first page, filters
  on the list of stories, and the history of each mailing, story and event.
- Erasing a person takes down the stories they are in and clears their words.
  Before this, a published story dropped out of the public list and its words
  stayed on record.
- Mailings and what became of each email, stories and events reach the
  warehouse as counts, dates and codes, without who they were for (migration
  0405, #370).
- Mailings: drafts, audiences from everyone who agreed, a CRM list or a CRM
  segment, an estimate of who a mailing would reach, sending through the
  consent-checked sender, stopping a mailing, and counts of what happened by
  reason.
- A visible unsubscribe link at the end of every mailing.
- Trying a sent mailing's failed emails again, up to three times
  (migration 0360), and who a mailing went to by name on its page.
- Mailings are about one of the funder's own consent purposes (migration
  0362), chosen from those it still offers.
- Stories: drafts, consent recorded for each person in a story, publishing
  only while every consent holds, taking a story down when a consent is
  withdrawn, and the stories published now as an agent tool.
