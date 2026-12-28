# Log emails against records, and take replies by email

This page is for whoever runs the server. It sets up the address staff copy
emails to, so Fairfold files them against the people, organisations and
grants they are about ([ADR 0062](../adr/0062-logged-email.md)). Once it is
on, an administrator finds the address under **CRM**, **Email logging**.

The same settings let people answer the emails Fairfold sends about their
application or grant. Each answer joins its conversation
([ADR 0096](../adr/0096-recorded-conversations-by-email.md)). There is nothing
more to set up for it. Without them those emails ask people to reply in the
portal.

Fairfold does not receive mail itself. You need:

- a domain (or subdomain) for logging addresses, such as `log.example.org`,
  with an MX record pointing at a mail server you control;
- that mail server, or a mail service, able to check DKIM and DMARC and to
  make one HTTPS request for each message (the relay);
- a long random secret the relay sends with each request.

## How it works

1. A member of staff copies or forwards an email to the funder's address,
   such as `log+k3m9q2x7a4b5c6d8@log.example.org`.
2. The relay checks the sender's DKIM and DMARC, adds an
   `Authentication-Results` header naming itself, and posts the message to
   `https://<your console host>/api/public/mail-log`.
3. Fairfold keeps the message only if that header says the sender's domain
   passed, and only if the sender is a member of the funder's team. It then
   matches everyone else in the message against the CRM and files it.

Anything sent to the logging address that is not vouched for is dropped
silently. Administrators see
counts of what was logged and refused, with reasons, never the messages.

A reply to a conversation comes the same way, to an address with a longer
token. It becomes that person's message if the relay vouches for the sender
and they are in the conversation. Otherwise it waits in the conversation for
staff to add it or set it aside.

## 1. Choose the settings

| Setting                    | What it is                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `TPS_MAIL_LOG_SECRET`      | The relay's bearer secret. At least 32 random characters, such as `openssl rand -base64 48`. |
| `TPS_MAIL_LOG_DOMAIN`      | The logging domain, such as `log.example.org`.                                               |
| `TPS_MAIL_LOG_AUTHSERV_ID` | The name the relay writes at the start of its `Authentication-Results` header.               |
| `TPS_MAIL_LOG_LOCAL_PART`  | Optional. The part before the `+`. Defaults to `log`.                                        |

Set the first three together or none of them: the API refuses to start with
only some. The worker needs all but the secret, and both kinds of install
below give them to it. With none set, the console says email logging is not available
on this server.

- **Docker Compose:** put them in `fairfold.env` (see the commented section
  in `fairfold.env.example`) and run `docker compose up -d`.
- **Helm:** set `mailLog.domain` and `mailLog.authservId` in your values,
  and the secret as `secrets.mailLogSecret` (or the `mail_log_secret` key of
  your existing secret).

The bundled proxy already lets this one route take messages up to 15 MiB
(about 21 MiB as base64). If you run your own proxy in front, allow the same
for `/api/public/mail-log`.

## 2. Point the domain at the relay

Add an MX record for the logging domain:

```text
log.example.org.  3600  IN  MX  10  mx.example.org.
```

Use a subdomain you do not use for anything else, so ordinary mail to the
funder never goes near it.

## 3. Set up the relay

The relay's request is:

```http
POST /api/public/mail-log
Authorization: Bearer <TPS_MAIL_LOG_SECRET>
Content-Type: application/json

{"recipient": "log+k3m9q2x7a4b5c6d8@log.example.org", "message": "<the whole message, base64>"}
```

It answers `202` whatever became of the message, `401` for a wrong secret,
and `413` for a message over 15 MiB. Retry on a `5xx` or a timeout; give up
on anything else.

### Example: Postfix with OpenDKIM and OpenDMARC

Set OpenDMARC's `AuthservID` (and OpenDKIM's, if it adds its own header) to
the name you give `TPS_MAIL_LOG_AUTHSERV_ID`, such as `mx.example.org`.

Save this as `/usr/local/bin/fairfold-mail-log` (needs `jq` and `curl`),
owned by root and executable:

```sh
#!/bin/sh
# Posts one message from Postfix to Fairfold. Exit 75 asks Postfix to retry.
set -u
tmp=$(mktemp) || exit 75
trap 'rm -f "$tmp"' EXIT
base64 -w0 > "$tmp" || exit 75
jq -n --arg r "$1" --rawfile m "$tmp" '{recipient: $r, message: $m}' |
  curl --silent --show-error --max-time 120 --output /dev/null \
    --write-out '%{http_code}' \
    -H "Authorization: Bearer $(cat /etc/fairfold/mail-log-secret)" \
    -H 'Content-Type: application/json' --data-binary @- \
    https://grants.example.org/api/public/mail-log > "$tmp.code" || exit 75
case $(cat "$tmp.code") in
  202) rm -f "$tmp.code"; exit 0 ;;
  5*) rm -f "$tmp.code"; exit 75 ;;
  *) rm -f "$tmp.code"; exit 69 ;;
esac
```

In `master.cf`:

```text
fairfold  unix  -  n  n  -  4  pipe
  flags=Rq user=fairfold argv=/usr/local/bin/fairfold-mail-log ${recipient}
```

In `main.cf`, accept mail for the logging domain and hand it to that
transport:

```text
relay_domains = log.example.org
transport_maps = hash:/etc/postfix/transport
```

and in `/etc/postfix/transport` (then `postmap /etc/postfix/transport`):

```text
log.example.org  fairfold:
```

### Example: a hosted inbound-mail service

Most mail services that can route a domain to a script (an email worker, an
inbound webhook) work, as long as they hand over the raw message with their
own `Authentication-Results` header. Base64 the raw message, post it as
above, and set `TPS_MAIL_LOG_AUTHSERV_ID` to the name at the start of that
service's header. Send yourself one message first and read its headers to
find it.

## 4. Switch it on and test

1. An administrator signs in and opens **CRM**, **Email logging**.
2. They choose **Make a logging address**. The page shows the funder's address.
3. Send a message from a member of staff's own work address to someone in
   the CRM, copying the logging address.
4. Within a minute or two the page shows it under **Latest emails** as
   logged, and the person's page lists it under **Emails**.

If it shows as refused, the reason says why: the sender is not a member of
the team, nobody in it is in the CRM, or the message could not be read. If
nothing shows at all, the relay did not post it or the header did not vouch
for the sender: check the relay's log, then that the first word of its
`Authentication-Results` header matches `TPS_MAIL_LOG_AUTHSERV_ID`.

To test a reply, write to somebody from a grant's **Conversations** and
answer the email that reaches them. It shows in the conversation within a
minute or two. If it waits under **Emails to check** as not vouched for, the
header did not vouch for the sender, as above.

## Changing the address or the secret

- **Address:** an administrator chooses **Make a new address** on the
  Email logging page. The old address stops working at once. Reply addresses
  do not change with it.
- **Secret:** change it in the relay and the settings together, then restart
  the API. Messages posted in between are refused with `401`; a relay that
  retries on errors other than `5xx` will need them resent.
