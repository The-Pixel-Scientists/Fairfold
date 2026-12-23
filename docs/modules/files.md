# Files

## What it is for

Use the file service when a person uploads a document. The platform checks
the name and type, scans the bytes, stores a clean file and records it in
`app.file`. Your module links the file to its own record.

The design is in [ADR 0047](../adr/0047-file-uploads.md) and
[ADR 0030](../adr/0030-files-and-reverse-proxy.md), both accepted, and
[ADR 0065](../adr/0065-larger-uploads.md) for files of more than 10 MB.

## Today

In use by grants applications. Staff can list and download a submission's
files. There is no route that gives a reviewer files, on purpose. See
"What it protects" below.

## How a module uses it

### Upload

A file arrives as a raw request body, not JSON. Declare the route with a raw
body and make it idempotent. This is from
`modules/grants/src/contracts/attachments/routes.ts`:

```ts
export const uploadAttachment = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/fields/:fieldId/files',
  params: z.strictObject({ applicationId: idSchema, fieldId: fieldIdSchema }),
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: attachmentViewSchema },
});
```

The browser sends the file with `upload()` from
`@pixel-scientists/domain/api`, and the name in the `File-Name` header. Paths and queries carry
ids only, never a file name.

In the handler, check your own rules first: who owns the record, whether it
still takes files, and how many it already has. Then call the service. From
`modules/grants/src/server/attachments/upload.ts`:

```ts
const result = await context.files.store({
  name,
  bytes,
  allowedTypes: field.allowedTypes,
  maxBytes: Math.min(field.maxBytes, MAX_FILE_BYTES),
});
if ('refusal' in result) {
  /* answer the problem after the commit */
}
```

`store()` checks the size, the name and the type from the file's bytes. It
inserts a pending row, scans the bytes with ClamAV, and writes the object to
storage only if the scan is clean. The verdict and the audit event
(`platform.file.uploaded` or `platform.file.refused`) are written in your
transaction. The limits are 10 MiB a file, and no SVG, HTML, archives or
programs. `allowedTypes` and `maxBytes` can only narrow them.

### Upload more than 10 MB

A larger file is sent in parts, scanned by the worker, and attached once it has
passed. Offer it beside the ordinary upload, never instead of it:

1. In your contracts, call `largeUploadRoutes(member, path, params)` with your
   own audience, permission and scope, and a path that ends in `/uploads`. Add
   one more route of your own, `POST <path>/:uploadId/attach`.
2. On your server, one handler begins an upload with
   `context.files.uploads.begin()`, after the same checks as a small file. The
   attach handler makes those checks again, calls
   `context.files.uploads.take()`, and links the file it answers.
3. Give both the same `target`, a string naming the record by id, such as
   `grants.historic_file:<id>`. An upload is reached only at the target it was
   begun for.
4. In `apps/api/src/modules.ts`, `uploadRoutes(contracts, { target, begin })`
   serves everything between the two.
5. In the browser, `uploadInParts()` from `@pixel-scientists/domain/api` sends
   the parts, waits for the scan and resolves to the id to attach.

`modules/grants/src/server/attachments/upload.ts` is the example. The most a
file can be is `largestOfType(type)`: 100 MB, or 50 MB for a Word, Excel or
OpenDocument file.

### Link

Your module never stores the file. It links `app.file` through its own join
table. The pattern is `grants.application_file` in
`packages/db/migrations/0011_grants_application/up.sql`:

- `tenant_id`, your record's id, `file_id` and `created_by`.
- Composite foreign keys to your record, to `app.file` and to
  `app.membership`, all `ON DELETE RESTRICT`.
- `UNIQUE (tenant_id, file_id)`. A file belongs to one record.
- A trigger that allows a link only while your record is open to change, and
  only for a clean file.
- No updates. Links are added and removed.

Link the file in the same transaction as the store. A file is linked once.
The link time and release time live on `app.file`, set by `app.link_file()`
and `app.release_file()`. Call them from your join table's trigger, as
`insight.link_output_file()` does in migration 0112. Release the file when
your record's retention says so. The daily file sweep then removes the
object.

### Download

Never give out a storage address. Download through the API, so the permission
check, your projection and the audit event all run. From
`modules/grants/src/server/attachments/handlers.ts`:

```ts
const attachments = await readStaffAttachments(tx, submissionId);
if (!attachments?.some((attachment) => attachment.id === fileId)) throw deps.notFound();
return context.files.send(fileId, { audit: true });
```

- Check that the file is linked to the record the caller may reach, and
  answer 404 if not.
- `send()` reads only a clean file of the caller's tenant. Another tenant's
  file, a file that is not clean and a missing file all answer 404.
- It checks the SHA-256 of the bytes before it sends anything.
- If the scanner's signatures are newer than the file's last scan, it scans
  again first. A match withholds the file. A scanner that cannot answer gives
  a 503 and sends nothing.
- The reply is an attachment with headers that stop a browser running it.
- `{ audit: true }` writes `platform.file.downloaded`. Use it for every staff
  download. An applicant reading their own files is not audited.

### Scan states

`scanStates` in `packages/domain/src/files/view.ts`:

| State      | Meaning                                                                            | Served |
| ---------- | ---------------------------------------------------------------------------------- | ------ |
| `pending`  | Being checked, during the request or by the worker                                 | No     |
| `clean`    | Passed                                                                             | Yes    |
| `withheld` | A later scan flagged it. A new scan can return it to clean, or staff can delete it | No     |
| `infected` | Virus found. Final                                                                 | No     |
| `error`    | The scanner could not decide. Final                                                | No     |

An error is never clean. The database allows only the changes in
`scanStateChanges`, in `packages/domain/src/files/scan.ts`.

### Screens

Use the shared upload control, `FileQuestion` in
`packages/ui/src/forms/`, with `FileDrop` from `packages/ui/src/data/`.

## What it protects

| Rule   | How                                                                                                                                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rule 2 | `app.file` has RLS. Storage keys can name only the row's own tenant                                                                                                                                         |
| Rule 4 | Uploads, refusals, downloads, withholds and deletions write audit events                                                                                                                                    |
| Rule 5 | `app.file.name` is classified personal, because a name often names a person. The object follows the retention of the record it is linked to. A refused file linked to nothing goes 12 months after its scan |
| Rule 6 | The name, type and size are checked again on the server. The actor is the session                                                                                                                           |

A file name can name the applicant, so it can break blind review. Grants has
no reviewer download route for this reason. If your module gives reviewers
files, project the file list for their audience and hide the names.

What breaks if you go around it:

- Storing bytes in your own table or bucket skips the scan, the hash check,
  the sweep and erasure.
- Serving a storage address skips the permission check and the audit event.
  The self-hosted stack has no public storage address for this reason.
- Trusting the browser's declared type lets an executable pass as a PDF. The
  service reads the type from the bytes.
- A join table without the unique key lets two records share a file, so
  releasing one deletes the other's.

## Before you merge

- [ ] The upload route has a raw body, `maxBytes` and `idempotent: true`.
- [ ] You check ownership and room before `context.files.store()`.
- [ ] A refusal from `store()` becomes a problem the person can act on.
- [ ] The join table has composite foreign keys and `UNIQUE (tenant_id,
file_id)`, and is classified, with RLS and a cross-tenant denial test.
- [ ] The join trigger calls `app.link_file()` and your release path calls
      `app.release_file()`.
- [ ] Every download goes through `context.files.send()`, after a check that
      the caller reaches the linked record. Staff downloads use
      `{ audit: true }`.
- [ ] A test shows another member of the same tenant gets a 404 for a file
      they should not reach.
- [ ] Reviewer views, if any, hide file names.
