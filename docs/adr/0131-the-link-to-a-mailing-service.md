# ADR 0131: The link to a mailing service

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Communications sends short mailings to people who agreed
([ADR 0033](0033-consent-and-communications.md)). Many funders already write
their newsletter in Mailchimp, and keep a second copy of their contacts there by
hand. The two drift apart: somebody unsubscribes in one and still hears from the
other.

A link has to keep one promise above all: when somebody says stop on either
side, both stop.

## Options considered

1. **Mailchimp's app sign-in (OAuth).** The funder presses a button and copies no key. It
   needs one app registered by whoever runs the server, with a fixed return
   address. Every self-hosted Fairfold would have to register its own.
2. **Webhooks for unsubscribes.** They arrive in seconds. They need a public
   address on the staff side, carry no signature, and are lost if the server is
   down, so a regular read is needed anyway.
3. **A key for the funder's own account, read every hour.** Slower by up to an
   hour. It works the same behind a firewall and on a hosted server.

## Decision

Option 3, with one open link for each organisation, to one audience, for one consent
purpose.

- **A service is an adapter.** The rules about who goes, when somebody left and
  what is erased are in one place and name no service. An adapter answers a
  short list of questions about one address, and decides nothing. Mailchimp is
  the first. A made-up practice service is the second, and the public demo uses
  it. Pardot (#880) would be a third.
- **No adapter can subscribe somebody again.** There is no such call to make. A
  person is added only after the service says it does not know the address, with
  a request that leaves the standing of an address it does know alone.
- **Consent is asked twice:** when the hour's work is planned, and again as each
  person goes. It is the same question a mailing asks.
- **An unsubscribe there is recorded as one made here.** The worker calls
  `party.record_unsubscribe()`, which ends the consent and suppresses the
  address. If they agreed here after they left there, the newer consent stands and
  they still are not subscribed there.
- **Archived is not the same as left.** Funders archive people who unsubscribed,
  so the service is asked when an archived person unsubscribed before they are
  taken to have been tidied away.
- **Where the service can't say, nobody is written to.** Mailchimp gives no time
  for an unsubscribe made by staff or by another tool, and an archived or
  deleted contact no longer shows that there was one (#1033). Recording a
  withdrawal would say something the person may never have asked for, and a funder
  who tidied a few thousand contacts away would lose their consent for good. So the consent
  stands and a mailing leaves them out, until they agree again or are subscribed
  there again. It is asked of the link's own rows as a mailing is sent, and
  still holds once the link has ended. A later link signs none of them up either,
  under any address or in any audience (#1034).
- **Leaving a list takes a tag off and no more.** The person has not asked to
  leave, and unsubscribing them could not be undone from here. The page says so,
  counts who has no tag and says to send campaigns to a tag.
- **What is owed is kept.** An erasure or an unsubscribe the service refused, or
  that a link ended before doing, is counted on the page and tried again, by the
  next link to the same audience if this one has ended.
- The id Mailchimp uses is made from the address, so it is personal data. It is
  cleared when the person is deleted there, or when the link ends with nothing
  owed about them.
- The key is sealed under `TPS_CONNECT_SECRET` for this purpose alone, only the
  worker can read it, and no answer, log or audit event carries it. Part of it
  names the host that is called, so a key of any other shape is refused.
- Linking has its own permission, `engage.service.manage`, with a step-up,
  because it decides where people's addresses go.
- A demo that anybody can sign in to takes no key.

## Consequences

- An unsubscribe can take an hour to cross. The guide says so.
- Mailchimp stores contacts in the United States. The page says so before it
  takes a key, and the choice and the privacy notice are the funder's.
- Each run is short and one batch long, so a list of 50,000 takes a while the
  first time, and other tools on the same account keep half of Mailchimp's
  allowance.
- The tests use a stand-in written from Mailchimp's published description, so
  they need no account and no key.
- Not covered: somebody who changes their own address there, and two people with
  one address, beyond what the guide says (#946). Staff still can't record that
  somebody asked to stop, except by unsubscribing them in the service (#947).
