# ADR 0065: Files of up to 100 MB

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amends:** [ADR 0047](0047-file-uploads.md) (limits, storage and keys),
  [ADR 0030](0030-files-and-reverse-proxy.md) (upload limits, the sweep)

## Context

An upload goes through the API in one request, is scanned while the person
waits, and stops at 10 MB. Building plans, scanned accounts and a historic
grant's papers are often larger, and people split them, shrink them until they
cannot be read, or email them. Issue #146 asks for more.

Three rules do not move:

- nothing is attached, served or read by a tool until it has passed a scan;
- the browser never gets an address in the file store, signed or not, and the
  file store is never reachable from the internet;
- the proxy lets through at most 10 MB in one request.

## Decision

### How a file arrives

1. **Begin.** The browser says the file's name and size. The API checks the
   person, the record and the question as it does for a small file, writes a
   `pending` row in `app.file` with a row in `app.file_upload` beside it, and
   answers with an id for each part.
2. **Send.** The browser sends the file 8 MiB at a time, each part a request to
   a path ending in `/files`, so the proxy's limits and its session check apply
   unchanged. The API passes each part to the store as one part of an S3
   multipart upload, at `quarantine/<tenant id>/<file id>`. A part whose answer
   was lost is sent again.
3. **Finish.** The API puts the parts together and queues
   `platform.upload_scan`.
4. **Scan.** The worker streams the object to clamd, and finds its size, its
   SHA-256 and its type in the same pass. If it passed and is what its name
   says, the worker copies it to `clean/`, checking every byte written against
   the scan, and marks it clean. The quarantined copy is deleted either way.
   When clamd or the store cannot answer, the file is not refused: the job
   runs again, up to eight more times over about an hour.
5. **Attach.** The browser watches until the scan has finished, then asks the
   module's own route to attach the file. That route checks the record and the
   question again. A file that is still being checked is a 409.

A file of 10 MB or less still goes in one request, as ADR 0047 has it.

### What keeps an unscanned file from being used

- The database lets only `app_worker` mark a file sent in parts clean
  (migration 0430). The API may only give up on one. A bug in the API cannot
  pass a file.
- Only a clean file can be linked to a record or sent, as before.
- The read key cannot reach `quarantine/`, and no route reads from there.
- An upload belongs to the member who began it and to the place it was begun
  for. Another member, another funder and another question all get a 404.

### Limits

- **100 MB** for a PDF or an image, and **50 MB** for a Word, Excel or
  OpenDocument file. Those are ZIP files, and clamd unpacks and scans each part
  of them. On a machine with four slow cores it took about 15 seconds for a
  95 MB PDF and about a second for every megabyte of a Word file, so a 95 MB
  one ran past the time it was given. A limit people are told is better than a
  refusal two minutes later.
- A file question still allows 10 MB unless the funder chooses more.
- **500 MB** of attachments for each application, up from 100 MB.
- clamd's `MaxScanTime` goes from 20 to 110 seconds in every kit. The worker
  waits 115. A request that scans a small file still waits 25 at most, so clamd
  may go on for a while with a file the API has given up on. The upload limits
  bound how often one person can cause that.
- A part counts its bytes towards ADR 0030's upload limits, but not as a file.
  The byte limits rise to 1 GiB for a member and 4 GiB for an address, in 12
  hours. One member may have ten uploads on their way at once.

### Downloads and rescans

A large file is streamed, never held in memory. The API hashes it as it goes
and keeps the last piece back until everything before it has matched, so a
changed object never arrives whole. When clamd has newer signatures the file is
scanned again before the first byte is sent, as ADR 0030 says. For a large file
that is a wait of up to two minutes for the first person to download it after
an update.

### Keys and tidying up

- The write key also creates, reads and deletes under `quarantine/`. No new key
  pair. The Compose kit, the stack and the Google Cloud configuration set this
  up. **Anyone who made their own storage policy, on Kubernetes for example,
  must add it.** Without it large files are refused with "try again", and
  everything else works as before.
- An upload nobody finished, and a clean one nobody attached, goes a day after
  it began, in the daily file sweep. Cancelling an upload, or leaving the page,
  removes it at once where the browser can still say so.
- Backups hold `clean/` alone, so they never hold an unscanned file.

### Where it is offered

Applicants' file questions, and the import of historic files. Evidence on due
diligence visits and checklists, and Impact's evidence, stay at 10 MB. Another
place offers it with `largeUploadRoutes()` and one route that attaches.

## Alternatives considered

- **Signed addresses, so the browser sends straight to the store.** The usual
  answer, and it saves the API the traffic. It puts the store on the internet,
  adds a storage origin to the content security policy and needs CORS rules on
  a store each operator chooses. ADR 0047 refuses signed addresses for reasons
  that have not changed.
- **A larger limit for one request.** Simple, but a request would hold an API
  connection, a database connection and up to 100 MB of memory while a slow
  line sends it, and a dropped connection loses everything.
- **Scan each part as it arrives.** clamd has to see the whole file: a virus or
  a macro can lie across two parts, and a ZIP's list of entries is at its end.
- **A resumable upload protocol such as tus.** It resumes after the browser
  closes, which this does not. It is also a second protocol beside the API's
  own contracts, with its own server library, for files that take a minute.

## Consequences

- The person waits for the scan with the page open: seconds for most files, up
  to about a minute for a large Word file. If they leave, the file is not
  attached and they choose it again. After ten minutes the page stops
  waiting, and choosing the same file again there goes on from the scan
  without sending it twice.
- The worker needs to be running for a large upload to finish. A small one
  never needed it.
- The worker holds one database connection for each scan, for up to five
  minutes with no word to the database. It asks for that in its own transaction
  and nowhere else.
- Each large file is written twice and read three times on the way in.
