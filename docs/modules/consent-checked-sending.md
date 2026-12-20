# Consent-checked sending

## What it is for

Use the checked sender whenever your module emails a person. Before each
send it asks party whether this person may be contacted for this kind of
message. If not, nothing is sent and you get a skip code.

The design is in [ADR 0033](../adr/0033-consent-and-communications.md)
(proposed). The person and their consent live in party
([ADR 0017](../adr/0017-bespoke-crm-party-core.md), proposed).

## Today

- The checked sender, `createCheckedSender()` in
  `apps/api/src/email/checked.ts`, is written and tested.
- Party's `mayContact()` and `emailRecipient()` are written and tested.
- The one-click unsubscribe routes are wired.
- No running path calls the checked sender yet. Grants' release, reminder and
  message emails still call the plain sender. `sendTemplateEmail()` in
  `modules/grants/src/server/email/send.ts` is built to take the checked
  sender but nothing passes one in.

Build your module's sending on the checked sender. Do not copy the plain
sender's path.

## How a module uses it

### 1. Give every template a purpose

A message is either `transactional` (a service message, such as "we received
your application") or `marketing` for a consent purpose. The type is
`MessageKind` in `modules/party/src/contracts/contact.ts`:

```ts
z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('transactional') }),
  z.strictObject({ kind: z.literal('marketing'), purpose: consentPurposeSchema }),
]);
```

A purpose is a key from the funder's own list
(`packages/domain/src/platform/consent-purposes.ts`, migration 0362), which
an admin keeps under **Settings**, **Contact purposes**. Every funder starts
with `future_funding`. A saved key is archived, never removed, because
consent rows, suppressions and unsubscribe links name it. The database checks
only a key's shape; the API checks it against the funder's list before it
records consent or saves a mailing.

Fix the purpose on the template version, as grants does with
`grants.email_template_version.purpose`. Read it from the version the outbox
row points at, never the latest version. A later edit then cannot turn a
service email into marketing.

### 2. Send from the worker, through an outbox row

Never send in the request. Write an outbox row in your own schema and queue
one job that holds the row's id and nothing else. This is from
`apps/api/src/decision-emails.ts`:

```ts
export const releaseEmailQueue = defineQueue(
  'grants.release_email',
  'tenant',
  z.strictObject({ decisionEmailId: idSchema }),
);
```

The job payload never holds an address, a name or a subject line. Queue the
job in the request's transaction, so a rollback removes both.

### 3. Call the checked sender

In the job, inside the tenant transaction, call `sendChecked()` with the
person's id and your message kind:

```ts
export interface CheckedMessage {
  readonly personId: string;
  readonly message: MessageKind;
  readonly subject: string;
  readonly text: string;
  readonly requestId?: string;
}
```

The sender does this in order:

1. Calls `mayContact()` for the person, the `email` channel and the message
   kind. A marketing message needs current consent for its purpose and no
   suppression. A transactional message needs no consent. In the code as it
   stands it is stopped only when the person is erased or has no address. It
   does not yet check for a bounced address, although the contract's comment
   says it should.
2. Reads the address through party's `emailRecipient()`.
3. For marketing only, signs an unsubscribe token and adds the one-click
   headers.
4. Sends.

You get one of three results:

- `{ sent: true }`
- `{ sent: false, skipped: true, code }`, a skip code from `skipCodes`
- `{ sent: false, skipped: false, code }`, a failure

Record the result on your outbox row. Skip codes are in
`modules/party/src/contracts/lists.ts`:

| Code                | Meaning                              |
| ------------------- | ------------------------------------ |
| `no_consent`        | The person never consented           |
| `consent_withdrawn` | They withdrew consent                |
| `suppressed`        | They asked not to be contacted       |
| `person_erased`     | Their data was erased                |
| `no_contact_point`  | There is no address for this channel |

A skip is not a failure. Do not retry it. Show it in your reports as "not
allowed". If the check itself fails, the sender returns a failure and sends
nothing.

### 4. Unsubscribe

A marketing message carries `List-Unsubscribe` and `List-Unsubscribe-Post:
List-Unsubscribe=One-Click` headers and a link to the portal's unsubscribe
page. The token holds a hash of the address, not the address. The public
routes are `getUnsubscribe` and `confirmUnsubscribe` in party's contracts,
served from `apps/api/src/public/unsubscribe/`. A person's unsubscribe writes
a suppression in party. Your module does nothing.

A transactional message carries no unsubscribe headers.

## What it protects

| Rule   | How                                                                                 |
| ------ | ----------------------------------------------------------------------------------- |
| Rule 2 | The check and the address read run in the tenant's transaction                      |
| Rule 5 | Addresses stay in party. Your module stores a person id, never a copy of an address |

What breaks if you go around it:

- Calling the plain sender for marketing skips consent and suppression. It
  ignores a person's choice not to be contacted.
- Putting an address in a job payload breaks the pg-boss exception in
  [ADR 0009](../adr/0009-background-jobs.md), which allows ids only.
- Copying the address into your table leaves it behind when party erases the
  person.
- Sending in the request means a slow mail server holds the request open, and
  a retry sends twice.
- Marking a marketing template as transactional avoids the check. The purpose
  is part of the template version for that reason.

The checked sender only reads. It records no consent, suppression or
decision.

## Before you merge

- [ ] Every template version has a purpose, and the sender reads it from the
      version on the outbox row.
- [ ] Sending happens in a worker job. The payload holds an id only.
- [ ] The job calls the checked sender, not the plain sender.
- [ ] The outbox row records the skip code or failure code.
- [ ] Your module holds a person id and no email address.
- [ ] A skipped message is not retried.
- [ ] A test covers no consent, withdrawn consent, suppression and an erased
      person.
