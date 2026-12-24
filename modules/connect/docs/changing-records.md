# Change records through the API

One of your own systems can add and change some records in Fairfold: an event
system can say who came, a website can add a new contact, a case system can
send its results. It does so as an **API client**, which an administrator makes
in **Integrations** and which can do only what they chose.

This guide is for the person who writes that system. The [OpenAPI document](../../../apps/api/openapi.json) describes every route in
full, with each field and each limit. A route a client may call is marked
`x-api-client` there, with the most sensitive kind of data it carries.

If you write TypeScript or JavaScript, [the client](../../../packages/sdk/README.md)
does the token, the keys and the retries below for you.

## What a client can and cannot change

An administrator chooses each of these on its own:

| They choose              | The client can                                                                                                 | It must also be able to read |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Organisations and people | Change their details and your own fields, add an identifier, and say who works with an organisation            | Organisations and people     |
| CRM records              | Add an organisation or a person, and record interactions, relationships and the ids they have in other systems | CRM records                  |
| CRM lists                | Make and rename lists, and choose who is on them                                                               | CRM records                  |
| Results in Impact        | Record and correct results, and add learning notes                                                             | Outcomes frameworks          |
| Events in Communications | Make and change events, and record who was invited and who came                                                | Mailings, stories and events |

Every change but one to a list carries personal data, so the administrator must
also let the client use personal data.

No client can award, reject, release, pay, approve, merge two records, delete a
record or change who has access. Those need a person, and the API refuses a
client that tries.

## Get a token

The administrator gives you a client id and a secret. Exchange them for a token,
which lasts 15 minutes:

```sh
curl https://console.example.org/api/public/oauth/token \
  --data grant_type=client_credentials \
  --data-urlencode "client_id=$CLIENT_ID" \
  --data-urlencode "client_secret=$CLIENT_SECRET"
```

Send the `access_token` it answers with on every request, as
`Authorization: Bearer <token>`. Keep the secret and the token on your server.
A web page cannot use them: a change that comes from a browser is refused.

## Send a key with every change

Every change needs an `Idempotency-Key` header holding a new UUID. If you send a
change and never hear back, send the same request again with the **same** key.
Fairfold makes the change once and answers both.

- A key counts for 24 hours, for your client and that route only.
- A retry answers with the record as it is now, which someone may have changed
  since.
- The same key with a different body is a `409`.
- If the first request is still running, the answer is a `409` with a
  `Retry-After` header. Wait that many seconds and send it again.
- A change that was refused did nothing, so you can use its key again.

A read needs no key. Nor do the two searches below, which are sent as a `POST`
so that a name or an id is never part of an address.

## Whose name is on the change

The audit log names your client. Beside it is the administrator who last chose
what the client may do, or who has approved it again since. The record names
that administrator as the person who answers for the change, and an
organisation's or person's own history says that the change came through the
API. If the administrator leaves, the client keeps working, and Integrations
asks another administrator to approve it.

## Before you add anyone, look

These two searches stop you making a second record for the same person.

If your system keeps its own id for people, look for that first. Send `system` as
`other`, and in `source` the name your system has under **Bring data in** in the
console, in any case. An administrator adds the name there first. Without
`source`, only an id that names no system is found:

```http
POST /api/console/crm/external-references/match
Content-Type: application/json

{
  "system": "other",
  "source": "Old grants database",
  "externalId": "contact-1042"
}
```

To see what is already like a record you are about to add:

```http
POST /api/console/crm/new-records/similar
Content-Type: application/json

{
  "kind": "person",
  "input": {
    "givenName": "Alex",
    "familyName": "Example",
    "email": "alex@example.org"
  }
}
```

Fairfold never merges what it finds. If you are not sure, leave it for a person.

## Organisations and people

Add an organisation or a person. The answer holds the new record's id:

```http
POST /api/console/crm/new-records
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "kind": "organisation",
  "input": {
    "name": "Exampleton Community Trust",
    "legalForm": "registered_charity",
    "registeredAddress": {
      "line1": "1 Example Street",
      "town": "Exampleton",
      "postcode": "EX1 1AA",
      "countryCode": "GB"
    },
    "website": "https://trust.example.org",
    "identifiers": []
  }
}
```

Then say what its id is in your system, so that you find it next time. A CSV file
from the same system finds it too:

```http
POST /api/console/crm/parties/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71/external-references
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "system": "other",
  "source": "Old grants database",
  "externalId": "org-377"
}
```

Change an organisation's details. A `PUT` replaces all of them, so read the
organisation first and send back what you are not changing:

```http
PUT /api/console/organisations/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "name": "Exampleton Community Trust",
  "legalForm": "registered_charity",
  "registeredAddress": {
    "line1": "1 Example Street",
    "town": "Exampleton",
    "postcode": "EX1 1AA",
    "countryCode": "GB"
  },
  "website": "https://trust.example.org"
}
```

Change a person's name or phone number. This route leaves their email
address alone, because it may be how they sign in:

```http
PUT /api/console/people/403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "givenName": "Alex",
  "familyName": "Example",
  "phone": "020 7946 0000"
}
```

Add a charity or company number. It is marked as unverified until a person
checks it:

```http
POST /api/console/organisations/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71/identifiers
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "scheme": "GB-CHC",
  "identifier": "1234567"
}
```

Say that a person is a contact for an organisation, and later when that ended:

```http
POST /api/console/organisations/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71/relationships
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "type": "contact_for",
  "personId": "403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71",
  "startsOn": "2027-01-04"
}
```

```http
PATCH /api/console/relationships/414dae40-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "endsOn": "2027-06-30"
}
```

Change the values of your organisation's own fields. Read the same address to
see the fields and their keys. A field you leave out stays as it is, and `null`
clears one:

```http
PUT /api/console/organisations/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71/fields
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "values": {
    "region": "North East"
  }
}
```

```http
PUT /api/console/people/403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71/fields
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "values": {
    "region": null
  }
}
```

## CRM

Record a note, a call, a meeting or an email on an organisation's or person's
timeline:

```http
POST /api/console/crm/parties/3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71/interactions
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "kind": "call",
  "occurredAt": "2027-02-09T14:30:00Z",
  "summary": "Talked through the spring report."
}
```

Record a relationship with an organisation. `kind` is one of Fairfold's own, or
the id of one of yours from `GET /api/console/crm/relationship-kinds`:

```http
POST /api/console/crm/parties/403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71/relationships
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "kind": "trustee",
  "organisationId": "3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71",
  "startsOn": "2025-09-01",
  "endsOn": null
}
```

```http
PUT /api/console/crm/parties/403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71/relationships/414dae40-7a2c-4e19-8d35-6b0c4f2a9e71/dates
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "startsOn": "2025-09-01",
  "endsOn": "2027-08-31"
}
```

Make a list, rename it, and choose who is on it, up to 500 at a time. Nobody is
told that they were put on a list, and being on one is not consent to email:

```http
POST /api/console/crm/lists
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "name": "Spring convening",
  "description": "Everyone invited in April."
}
```

```http
PATCH /api/console/crm/lists/4591f284-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "name": "Spring convening 2027"
}
```

```http
POST /api/console/crm/lists/4591f284-7a2c-4e19-8d35-6b0c4f2a9e71/members
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "partyIds": [
    "3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71",
    "403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71"
  ]
}
```

```http
POST /api/console/crm/lists/4591f284-7a2c-4e19-8d35-6b0c4f2a9e71/members/removal
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "partyIds": [
    "403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71"
  ]
}
```

## Results in Impact

Record a result for an indicator, and correct one. A result counts straight
away. `evidence` lists files already in Fairfold, and a client cannot upload
one, so send back what the result has:

```http
POST /api/console/indicator-results
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "frameworkId": "425ebf51-7a2c-4e19-8d35-6b0c4f2a9e71",
  "indicatorId": "436fd062-7a2c-4e19-8d35-6b0c4f2a9e71",
  "programmeId": null,
  "applicationId": null,
  "periodStart": "2027-01-01",
  "periodEnd": "2027-03-31",
  "value": 412,
  "note": "From the case system.",
  "evidence": []
}
```

```http
PUT /api/console/indicator-results/4480e173-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "value": 418,
  "note": "Six late entries added.",
  "evidence": []
}
```

Add what you learned to a framework, or to one of its outcomes:

```http
POST /api/console/learning-notes
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "frameworkId": "425ebf51-7a2c-4e19-8d35-6b0c4f2a9e71",
  "outcomeId": null,
  "text": "Evening sessions reached more parents than mornings did."
}
```

## Events in Communications

Make an event and change it. A `PUT` replaces the event's details:

```http
POST /api/console/events
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "title": "Spring convening",
  "kind": "convening",
  "startsOn": "2027-04-14",
  "endsOn": null,
  "place": "Exampleton Town Hall",
  "description": "A day for everyone we fund.",
  "capacity": 80,
  "programmeId": null,
  "registrationFormId": null
}
```

```http
PUT /api/console/events/46a30395-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "title": "Spring convening",
  "kind": "convening",
  "startsOn": "2027-04-14",
  "endsOn": null,
  "place": "Exampleton Town Hall",
  "description": "A day for everyone we fund.",
  "capacity": 100,
  "programmeId": null,
  "registrationFormId": null
}
```

Record a person against an event, and then whether they came. The person must be
in Fairfold already. `status` is `invited`, `registered`, `attended`, `spoke` or
`did_not_attend`:

```http
POST /api/console/events/46a30395-7a2c-4e19-8d35-6b0c4f2a9e71/attendees
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "personId": "403c9d2f-7a2c-4e19-8d35-6b0c4f2a9e71",
  "organisationId": "3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71",
  "status": "registered"
}
```

```http
PUT /api/console/events/46a30395-7a2c-4e19-8d35-6b0c4f2a9e71/attendees/47b414a6-7a2c-4e19-8d35-6b0c4f2a9e71
Idempotency-Key: <a new UUID>
Content-Type: application/json

{
  "organisationId": "3f2b8c1e-7a2c-4e19-8d35-6b0c4f2a9e71",
  "status": "attended"
}
```

## When a request is refused

Every refusal is a JSON [problem](https://www.rfc-editor.org/rfc/rfc9457) with a
`title`, usually a `detail` in plain words, and a `requestId` to quote to
whoever runs your Fairfold.

| Status | What it means                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `400`  | The body, or the key, is missing or not in the right form. The problem lists each field that is wrong.                   |
| `401`  | The token has run out or the client was revoked. Get a new token once, then stop.                                        |
| `403`  | The client may not do this, or may not use personal data. An administrator can change that in Integrations.              |
| `404`  | There is no such record in this organisation, or that tool is switched off.                                              |
| `409`  | The key was used for something else, the first request is still running, or the record is in a state that cannot change. |
| `429`  | Too many requests this minute. Wait for the seconds in `Retry-After`. An administrator sets the limit for each client.   |

Send a `5xx` or a dropped connection again with the same key, waiting longer
each time.
