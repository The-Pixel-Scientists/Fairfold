# Changelog

Newest first, one section per release tag, such as `connect-v0.1.0`. Changes
not yet released sit under "Unreleased".

## Unreleased

Planned as `connect-v0.1.0`, the first release, for the wave 2 launch in
June 2027. It is not released yet.

### Added

- API clients that a tenant administrator makes, with a secret shown once
  and a short list of permissions to choose from.
- A token route (OAuth client credentials) that gives a client a token for
  15 minutes, and read access with it to the routes marked for clients:
  the list of submissions and one submission.
- Signed webhooks for an application being submitted and a decision being
  released, with retries, a delivery log kept for 30 days and re-sending.
- An Integrations screen in the console for clients, secrets and webhooks.

### Security

- Every table is isolated by tenant in the database.
- Making or changing a client, a secret or a webhook asks you to confirm
  it is you, and is audited.
- A client can only read, only the routes marked for clients, and never
  special category data. Personal data needs the administrator's say-so
  for that client.
- Secrets and tokens are stored as hashes. Signing secrets are sealed, and
  the API cannot read them back.
- A sensitive read by a client is audited with the client named.
- A webhook is sent only to a public internet address over HTTPS, and a
  redirect is never followed.
