# ADR 0062: Logging emails against records by copying a logging address

- **Status:** proposed
- **Date:** 2026-12-15
- **Deciders:** Aaron Gardner

## Context

Issue #212 asks for the email a funder's staff send and receive about an
organisation, a person or a grant to sit on that record, the way a CRM
keeps them. The usual routes are a mailbox add-in or reading each person's
mailbox through Microsoft Graph or Gmail. Both tie Fairfold to one mail
provider, and both need a grant that reads far more mail than anyone means
to log.

The route that works with every mail provider is the one CRMs call a
"BCC address": a member copies (or forwards) a message to an address of
the funder's own, and Fairfold files it.

Constraints:

- [ADR 0010](0010-authentication-security-rules.md): secrets as files, no
  route without an authority.
- Anyone can write any From address. Whatever Fairfold does with a message
  must not rest on a From line nobody has checked.
- The API connects as `app_api` with a tenant set from the session. A
  message from a relay has no session, so the tenant has to come from
  something the relay cannot forge.
- Personal data in an email is subject to access and erasure like the rest
  of the CRM.

## Decision

### One address per funder, on a domain the server owns

Each funder has one logging address, `log+<token>@<domain>`. The domain is
the server's (`TPS_MAIL_LOG_DOMAIN`), the local part is `log` unless
`TPS_MAIL_LOG_LOCAL_PART` changes it, and the token is 16 random base32
characters held in `crm.mail_log_address`. An administrator with
`crm.mail_log.manage` switches logging on or off and can replace the
address (step-up), which stops the old one at once.

### A relay posts each message to the API

The server does not run a mail server. Whatever receives mail for the
domain (Postfix, an Email Worker, a cloud inbound-mail service) posts each
message to `POST /api/public/mail-log` as JSON, `{recipient, message}`,
where `message` is the RFC 5322 message in base64 (at most 15 MiB), with
`Authorization: Bearer <TPS_MAIL_LOG_SECRET>`. The route is exempt from the
Origin check, as the relay is not a browser.

A wrong secret answers 401. After that, every outcome answers 202 alike,
whether the address is live, unknown or switched off, so the route tells a
caller nothing about which addresses exist.

### Only a vouched-for sender is kept

The API reads the topmost `Authentication-Results` header that names the
relay (`TPS_MAIL_LOG_AUTHSERV_ID`). It keeps the message only if that header
records DMARC pass for the From domain, or a DKIM pass for that domain or a
parent of it. Headers from any other server, or lower down, are ignored, as
a sender can add their own. A message that is not vouched for is dropped
without trace.

### A definer function picks the tenant; a job does the rest

`crm.receive_logged_email(token, message, request)` is an approved
function (owner `owner_crm_receive_logged_email`). It is the one thing that
turns a token into a tenant: it stores the raw message in `crm.mail_inbox`
for the enabled address with that token and returns the tenant, or nothing.
The API then sends a `crm.mail_log` job in that tenant. A fan-out every 15
minutes catches anything a lost job left waiting.

The job runs as `app_mail_log`, a NOLOGIN role `app_worker` may only SET
(roles script v9). It can read the inbox, the people and grants it matches
against and the membership list, write the logged email tables, and
nothing else. It:

1. refuses the message if logging, or the CRM, was switched off after it arrived;
2. refuses it unless the From address belongs to a member of the team,
   through the person record linked to their sign-in;
3. matches every other address in From, To, Cc and quoted headers of a
   forwarded message against people's and organisations' email addresses,
   adding the organisations a matched person belongs to;
4. matches grants by a console link in the body, by an external reference,
   or as the only live grant of a single matched organisation;
5. stores the email (`crm.logged_email`), its links to people and
   organisations (`crm.logged_email_party`) and grants
   (`crm.logged_email_record`), and adds an email interaction to each
   matched party's timeline, recorded by the sender;
6. stores attachments through the file service, so they are type-checked
   and virus-scanned like any upload, at most 20 a message;
7. clears the raw message from the inbox, keeping only its outcome.

Outcomes (`logged`, `repeated` for a Message-ID already logged,
`not_a_member`, `unreadable`, `nobody_matched`, `logging_off`) are shown to
administrators as counts and reasons, never as message content.

### Reading

Anyone who can read the CRM record can read its emails. Staff can take a
wrongly matched grant off an email. Each read of an email is audited per
person named in it, as a read of personal data.

### Merge, access and erasure

Merging parties moves their email links. A subject access export includes
the emails linked to the person. Erasing a person blanks the subject, body
and addresses of every email they are linked to, marks it erased and
erases its attachments, keeping the row so counts and the timeline still
add up.

### Replies to a conversation

[ADR 0096](0096-recorded-conversations-by-email.md) sends replies through the
same route, relay and settings. A reply address has a token of 32 characters.
Unlike a logged email, a reply nobody vouches for is held for staff, not
dropped.

### Emails a member adds

[ADR 0110](0110-emails-dropped-on-a-record.md) lets a member drop an email on a
record. It is kept in the same tables and says that nobody vouched for it.

## Consequences

- Works with any mail provider: the funder needs an MX record for the
  logging domain and a relay that can make one HTTPS request a message.
  `docs/self-hosting/logged-email.md` gives a Postfix and an Email Worker
  example.
- Nothing is logged unless a member chose to copy it, so the CRM holds only
  the mail someone meant to keep.
- A member whose provider does not sign mail with DKIM, or a domain with no
  DMARC, cannot log email. That is deliberate.
- Adding a grant to an email from the console, and an Emails panel on the
  grant page, are left for a follow-up: the list route exists
  (`GET /console/crm/grants/:applicationId/emails`).
- Off by default: the three settings must be set together, or the server
  refuses to start, and with none set the console says logging is not
  available on this server.
