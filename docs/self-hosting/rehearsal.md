# Clean-install rehearsal

Before each release candidate, someone who did not build the release
installs it from these guides alone, on a cloud account and domain that
have never run Fairfold, and writes down every place they had to guess.
This is the test of the v1.0 promise: a funder can take a release, host it
on their own domain, and it works. The target is under an hour for a
competent administrator, from an empty server to the first administrator
signed in.

Run it on a release candidate tag, such as `v0.9.0`, not on `main`.

## Set-up (not timed)

- [ ] A new cloud account or project, with no earlier Fairfold resources.
- [ ] A domain or subdomain never used for Fairfold, with DNS you control.
- [ ] A mail relay account that may send from that domain.
- [ ] An S3-compatible bucket with object lock at a second provider, which
      you can abandon (its locks will outlive the rehearsal).
- [ ] A fresh Ubuntu 24.04 server, 4 GB of memory, ports 22, 80 and 443 open.
- [ ] A stopwatch, and a notes file for every question you had.

## Compose on one server (timed)

Follow [Install](install.md) exactly, and nothing else. Record the time at
each heading.

- [ ] 1. Server prepared: Docker, Compose, cosign, openssl.
- [ ] 2. Kit fetched at the tag; `./fairfold install` made the secrets.
- [ ] 3. `fairfold.env` filled in.
- [ ] 4. `./fairfold pull` verified all five images.
- [ ] 5. Let's Encrypt certificate issued; `./fairfold status` all ready;
      both host names load in a browser with no warning.
- [ ] 6. `./fairfold mail-test` arrived, not in junk.
- [ ] 7. `./fairfold first-run` invitation arrived; the administrator set a
      password and authenticator, signed in, and invited a second person.
- [ ] Stop the clock. Under 60 minutes?

Then, not timed:

- [ ] An applicant signs up on the portal, applies to a round, uploads a
      file, and the administrator sees it.
- [ ] Backups set up from [Backups and restores](backup-and-restore.md);
      `./fairfold backup` complete; `./fairfold restore-drill` passed. Record
      its time.
- [ ] `./fairfold restore --replace` of that backup: the application and its
      uploaded file open afterwards, and everyone can sign in. Record its time.
- [ ] [Hardening checklist](hardening.md) worked through; note anything that
      could not be ticked.
- [ ] `./fairfold upgrade` from the previous release candidate, if there is
      one, with the data still there afterwards.
- [ ] `./fairfold certificate renew` runs from cron without error.

## Google Cloud (timed separately)

Follow [Google Cloud](google-cloud.md) in a new project, with the client's
own domain.

- [ ] Images copied and verified; every root applied; `prepare` and
      `migrate` passed.
- [ ] Both host names load through the load balancer with a valid
      certificate.
- [ ] `tenant-create` invitation arrived and the administrator signed in.
- [ ] `restore-drill.sh` passed; record its time.

## Afterwards

- [ ] Every guess, error and slow step is an issue in the repository,
      labelled `area: self-hosting`, before the release is tagged.
- [ ] Tear everything down except the backup bucket, whose locks run out on
      their own.
- [ ] Record the date, release, times and outcome at the end of this file.

## Rehearsals so far

| Date | Release | Target | Install time | Restore time | Outcome |
| ---- | ------- | ------ | ------------ | ------------ | ------- |
| 2026-12-19 | v0.10.0 | Compose in a new WSL Ubuntu 24.04 distro, behind Caddy on another server over an SSH tunnel (TLS ended in front, so the Let's Encrypt step was not run); stand-in mail relay and object-lock store | About 8 minutes to first-run, Docker included; the wait for DNS not counted | 14 s (no uploaded files yet) | Passed; upgrade not run, as no earlier release has published images. Findings on #110 |
