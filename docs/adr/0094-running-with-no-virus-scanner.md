# ADR 0094: Running with no virus scanner

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

Every file someone adds is checked by ClamAV before it is kept, and again
before it is sent if the signatures have changed since
([ADR 0047](0047-file-uploads.md)). ClamAV holds nearly 1 GB of signatures in
memory, so it needs a machine that is always on. The hosted demo has none, to
keep its cost down.

Until now such an install was given an address where nothing answers. Each
upload failed as "not checked", which reads as though something is wrong with
the file, and people tried again. The demo's own documents were listed with
names and sizes but could not be opened, because the seed stored no file.

## Options considered

1. **Skip the check where there is no scanner.** Files would then pass between
   people unchecked on a public site. This is the thing the scanner is for.
2. **Leave it.** It costs nothing, and the message stays wrong.
3. **Let an install say that it has no scanner.** It then refuses each file
   straight away and says why.

## Decision

Option 3.

- `TPS_SCANNER=off` tells the API and worker that there is no scanner. Without
  the setting nothing changes: the scanner's address is still required, and an
  install without it does not start.
- With it off, adding a file is refused before anything is sent, with a message
  that the site has no virus scanner and that nothing is wrong with the file.
  A file somebody added earlier is not sent either.
- A file Fairfold makes itself, such as an export, is still made and sent. Its
  contents come from the database, not from an upload.
- The hosting code accepts it for a demo only.
- The demo seed's documents are each a one-page PDF made from the document's
  name when somebody opens it. The API sends one only when the file's recorded
  SHA-256 is that page's, which no uploaded file's can be by accident, so
  nothing stored is skipped or replaced. They need neither storage nor a scan.

## Consequences

- An organisation could turn the scanner off on its own server. It then has an
  install that takes no files, which is safe and not very useful.
- An export made while the scanner is off has no scan recorded. It is checked
  when it is next sent with a scanner on.
- Turning a scanner on later needs no change to any record.
