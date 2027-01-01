# Search providers

## What it is for

The console has one search box that looks across tools. Your module adds its
records to it by exporting a search provider. The platform fans one term out
to every provider the caller may use. The design is in
[ADR 0025](../adr/0025-party-matching-merge-and-search.md) (proposed).

## Today

In use by party (organisations and people), grants (applications and
grants), Bid Manager (bids and funders), Fund Accounting (funds), Activities
(projects), Fundraising (campaigns), Volunteers (roles) and Recruitment (vacancies). A kind also needs its page and the
permission it is found with in `apps/console/src/shell/search/addresses.ts`:
a member who could find nothing gets no search box. The route is `POST /console/search`. A form that
chooses a person or an organisation uses `POST /console/party-search`, which asks
the party provider alone and needs only `party.records.read`. The index for party is migration
`0050_party_search`.

The box in the header shows the first few records of each kind. Its last row,
or Enter with nothing chosen, opens `/search`, which lists more of them. The
page asks for up to `SEARCH_LIST_LIMIT` results from each module through the
request's `limit`. Without a `limit` a module gives `SEARCH_GROUP_LIMIT`.

## How a module uses it

### 1. Declare the provider

Build it with `defineSearchProvider()` from
`@pixel-scientists/domain/platform/search`. It throws if the provider breaks a
rule. This is grants' provider, from `modules/grants/src/server/search/index.ts`:

```ts
export const applicationSearch = defineSearchProvider({
  module: 'grants',
  kind: 'grants.application',
  permission: 'grants.applications.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [
    { id: 'organisation_name', sensitivity: 'internal', audiences: staff },
    { id: 'organisation_identifier', sensitivity: 'internal', audiences: staff },
  ],
  label: 'internal',
});
```

The rules `checkSearchProvider()` enforces:

- `kind` is `<module>.<entity>` for your module.
- `permission` is a console permission, and `scopes` are among that
  permission's scopes.
- `audiences` are `staff`, `reviewer` or `blind_reviewer`, each once. A
  provider for reviewers returns `grants.application` only, under the
  `assigned_review` scope.
- Special category data is never searchable. Form answers are never
  searchable.
- A blind reviewer never matches on a field that identifies the applicant or
  holds personal data.
- If the label or any field is personal, the provider names a `readAction`
  from your module's own audit actions. The server writes it for the results.

### 2. Write the search

The search function takes the term, the audience and a limit. It does not
take a tenant, a member or a permission. It runs in the request's tenant
transaction, so RLS keeps every match in the caller's tenant.

- Match only on `searchableFields(provider, audience)`. If that is empty,
  return nothing.
- Use `pg_trgm` similarity and substring matching, and the generated
  `tsvector` columns. No external search engine (rule 1).
- Pass the term as a parameter. Never build it into SQL text.
- Build the label only from what the audience may see. A blind reviewer's
  label is the application's reference and nothing else.
- Return hits with `kind`, `id`, `label` and `module`. Cut labels to the
  contract's 200-character limit.
- A hit may also carry a `detail`: where the record stands, in a word or two,
  such as "Assessment" or "Live". It is for staff searches only, because it can
  say what was decided. The runner refuses one in a reviewer's results.
- Leave out records that no longer exist for search, such as merged or
  erased parties.

For a record found by its name alone, `nameMatches()` and `nameLikeness()`
from `@pixel-scientists/db` are the whole condition and order. Bid Manager's
`modules/finder/src/server/search.ts` is the model.

Party's person search is the model for personal columns:
`modules/party/src/server/search/index.ts`. Grants' application search shows
how to reuse another module's provider through its published function.

### 3. Register it

Export your provider with its search as a list, as grants does:

```ts
export const grantsSearch = [{ provider: applicationSearch, search: applications }] as const;
```

A module with more than one kind of record adds an entry for each, as grants
does for `grants.award`.

Then add it to `searchEntries` in `apps/api/src/platform/search/index.ts`.
That is one line, in the API's code, so ask the lead. The handler checks every
provider when it is made, and the API will not start with one that breaks the
rules.

### 4. Index and classify

An index or generated search column is classified as its source column, with
the source's retention rule. Migration 0050 shows the pattern. Erasure clears
the source column, so a generated column follows. A provider's field must be
declared no less sensitive than the classification map says. A test in
`apps/api/src/platform/search/providers.test.ts` compares them for every
registered provider.

## What it protects

| Rule   | How                                                                    |
| ------ | ---------------------------------------------------------------------- |
| Rule 1 | `pg_trgm` and full-text search on plain PostgreSQL. No external engine |
| Rule 2 | The search runs in the caller's tenant transaction                     |
| Rule 4 | A provider with a `readAction` has each result audited, with ids only  |
| Rule 5 | Search columns follow their source column's classification             |
| Rule 8 | No answer is searchable, and only staff see where a record stands      |

The term never leaves the request body. The route is a POST so the term stays
out of URLs, server logs and browser history. The `/search` page keeps the
term in memory for the same reason, so a reload starts with an empty box. The
route is not idempotent, so `call()` never retries it. The server never writes the term to the audit log,
and no message repeats it.

The runner also checks the answer against the audience's response schema.
A provider that returns more than its audience may see is refused, not
filtered.

What breaks if you go around it:

- Reading the term from a query string puts people's names in logs and
  history.
- Matching on a field the audience should not see lets a search act as a
  side channel. A blind reviewer who searches for a name and gets a hit has
  learned who applied.
- A personal result with no `readAction` is a sensitive read that is not
  audited.
- Skipping RLS, for example by using a separate connection, shows another
  tenant's records.

## Before you merge

- [ ] The provider is built with `defineSearchProvider()` and listed in
      `searchEntries`.
- [ ] Each field's sensitivity matches the classification map.
- [ ] A personal label or field has a `readAction`.
- [ ] The search matches only on `searchableFields()` and uses parameters.
- [ ] A test shows another tenant's records are not found.
- [ ] A test shows a caller without the provider's permission gets no
      results from it.
- [ ] A test shows a member whose scope does not reach a record does not find
      it.
- [ ] Erased and merged records are not found.
