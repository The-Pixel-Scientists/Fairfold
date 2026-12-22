# ADR 0085: Feeds that send soon after a change and read only what changed

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

[ADR 0061](0061-warehouse-feeds.md) sends a funder's warehouse what changed
since the last run, every hour or every day. To find what changed, each run
reads every table of every tool, and every version kept of every row. That is
the same work on a quiet Sunday as after a busy round closes, and it is too
much work to do every few minutes. Issue #367 asks for a feed that runs soon
after a record changes and loads only what changed.

Constraints:

- What a run sends must stay right. A row missed is a wrong figure in
  someone's board report, and nobody would know.
- Row versions are kept once for each tenant and shared by its feeds and the
  snapshot download.
- Every state change writes an audit event in the same transaction
  ([architecture rule 4](../ARCHITECTURE.md)), whose code starts with the tool
  that made it.

## Options considered

1. **Read from the database's replication log.** The most exact, and the
   usual way for a system built around it. It needs a replication slot, a
   role that reads every tenant past row-level security, and a process that
   never stops, on every self-hosted install.
2. **A trigger on each source table** that marks its tool as changed. Exact,
   but adds a write and a lock to every change of about 60 tables, for a
   feature most funders will not switch on.
3. **An `updated_at` filter in each tool's reads.** Several tables have no
   such column, deleted rows leave no trace, and a row built from several
   tables needs all of them checked.
4. **The audit log** says which tools changed since the last run, and the run
   reads those tools again whole. Nothing new is written. It relies on every
   change writing its event, and it reads a whole tool for one changed row.

## Decision

Option 4, with a full read every day to put right anything it misses.

**A new choice, "Soon after a change".** The scan that finds feeds to run now
comes round every five minutes instead of every hour. It gives such a feed a
run when an audit event since the feed last read touched a tool in the
warehouse. Runs of a feed are at least four minutes apart, so a change
reaches the warehouse within about ten minutes. When a run fails the feed
waits an hour before it tries again. Hourly and daily feeds stay as they were.

**A run reads the tools that changed.** Each run records how far through the
audit log it had read (`read_through`) and which tools it read. The next run
of any of the tenant's feeds starts from there:

- Events that only say somebody looked at or downloaded something are ignored.
- A tool is read when it has an event of its own, or when a tool it is built
  from has one. Each warehouse contribution names those in `alsoReads`: Grants
  names Payments, whose dates it reports, and CRM and Due Diligence name
  organisations and people. A test watches every query a contribution makes
  and fails on a tool it has not named.
- CRM adds and changes organisations and people, so its events count for them.
- Every tool is read after two records are merged or a merge is undone, after
  an erasure, after retention has run, and when a tool is switched on or off
  or the tenant's settings change.

A table that was not read keeps its versions as they are.

**Every tool is read once a day,** and also when a person presses Send now,
when a destination is new or has moved, and when the model changes.

**A run reads up to two minutes ago.** An event carries the time its
transaction started, so one that has just been kept may be dated a little
earlier than events a run has already seen. No
request holds a transaction open that long. A background job that runs longer is picked up by the next
event of the same tool, or by the daily read.

**A run reads fewer versions.** It reads the versions written since the last
run that worked. Only when there are some to send does it read whole the
dimensions other tables refer to and the commitments the rollups add up.

The audit log gains an index by tenant and time. The audit log page sorts
that way already, without an index until now.

## Consequences

- A funder can have figures minutes old without their install doing more work
  when nothing changes.
- A state change that writes no audit event is up to a day late in the
  warehouse. It is also a breach of architecture rule 4, and to be fixed there.
- One change to a tool with many rows still reads that whole tool. If a large
  funder finds this slow, the tool's contribution can take a list of changed
  records, which the audit events hold already.
- The run history says why each run happened and which tools it checked.
- The scan job now runs 288 times a day for each tenant. With no feed that is
  one small query.
- BigQuery bills the funder's project for loads and queries. The guide says to
  check that before choosing the new schedule.
