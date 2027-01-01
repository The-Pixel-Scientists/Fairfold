// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Policies' handlers (#394, ADR 0069): the keeper's list and record, and
// the library everyone who is asked reads from, in the console and in the
// portal. A draft is private to those who keep policies. A file is uploaded
// first, scanned and stored unlinked; saving the draft links it (ADR 0030).

import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import type { FileView } from '@pixel-scientists/domain/files';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  addMonths,
  governanceMessages,
  governanceRefusals,
  POLICY_PAGE_SIZE,
  POLICY_WARNING_DAYS,
} from '../contracts/index.ts';
import type {
  LibraryPolicy,
  Policy,
  PolicyApproval,
  PolicyDraft,
  PolicyInput,
  PolicyLibrary,
  PolicyList,
  PolicyNeed,
  PolicyQuery,
  PolicyRead,
  PolicyRow,
  PolicyToRead,
  PolicyVersion,
} from '../contracts/index.ts';
import {
  addDays,
  changesBetween,
  fieldProblem,
  governanceDb,
  isTaken,
  iso,
  matches,
  pageOf,
  todayFor,
  type Args,
  type FilesContext,
  type GovernanceContext,
  type GovernanceDependencies,
  type MemberLabel,
  type Tx,
} from './context.ts';
import { checkNamed, groupNames, ownerNames } from './names.ts';

export interface PolicyParams {
  readonly params: { readonly policyId: string };
}

export interface FileArgs<I> extends Args<I> {
  readonly context: FilesContext;
}

const selectPolicies = (tx: Tx) =>
  governanceDb(tx)
    .selectFrom('governance.policy')
    .select((eb) => [
      'id',
      'title',
      'summary',
      'category',
      'owner_id',
      'board_id',
      'review_months',
      eb.cast<string | null>('next_review_on', 'text').as('next_review_on'),
      'staff_read',
      'trustees_read',
      eb.cast<string | null>('retired_on', 'text').as('retired_on'),
      'updated_at',
    ]);

type PolicyRecord = Awaited<
  ReturnType<ReturnType<typeof selectPolicies>['executeTakeFirstOrThrow']>
>;

/** Every version but its words, which only a policy's own page needs. */
const selectVersions = (tx: Tx) =>
  governanceDb(tx)
    .selectFrom('governance.policy_version')
    .select((eb) => [
      'id',
      'policy_id',
      'number',
      'file_id',
      'change_note',
      'approved_at',
      'approved_by',
      eb.cast<string | null>('approved_on', 'text').as('approved_on'),
      eb.cast<string | null>('effective_on', 'text').as('effective_on'),
      'decision_id',
      'updated_at',
    ])
    .orderBy('number');

type VersionRecord = Awaited<
  ReturnType<ReturnType<typeof selectVersions>['executeTakeFirstOrThrow']>
>;

interface Standing {
  readonly inForce: VersionRecord | undefined;
  readonly coming: VersionRecord | undefined;
  readonly draft: VersionRecord | undefined;
}

/** Which version is in force today, which is approved and still to come, and the draft. */
function standingOf(versions: readonly VersionRecord[], today: string): Standing {
  const approved = versions.filter((version) => version.effective_on !== null);
  const inForce = approved.findLast((version) => (version.effective_on ?? '') <= today);
  return {
    inForce,
    coming: approved.findLast(
      (version) => (version.effective_on ?? '') > today && version.number > (inForce?.number ?? 0),
    ),
    draft: versions.find((version) => version.approved_at === null),
  };
}

const dates = (version: VersionRecord | undefined): PolicyRow['inForce'] =>
  version === undefined || version.approved_on === null || version.effective_on === null
    ? null
    : {
        id: version.id,
        number: version.number,
        approvedOn: version.approved_on,
        effectiveOn: version.effective_on,
      };

/** Whether someone is among those a policy asks. */
const isAsked = (
  policy: Pick<PolicyRecord, 'staff_read' | 'trustees_read'>,
  member: Pick<MemberLabel, 'staff' | 'trustee'>,
) => (policy.staff_read && member.staff) || (policy.trustees_read && member.trustee);

const grouped = <T extends { readonly policy_id: string }>(rows: readonly T[]) => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.policy_id);
    if (group === undefined) groups.set(row.policy_id, [row]);
    else group.push(row);
  }
  return groups;
};

const readingsOf = async (tx: Tx, versionIds: readonly string[]) =>
  versionIds.length === 0
    ? []
    : governanceDb(tx)
        .selectFrom('governance.policy_reading')
        .select(['policy_version_id', 'membership_id', 'created_at'])
        .where('policy_version_id', 'in', [...versionIds])
        .execute();

async function filesOf(tx: Tx, ids: readonly (string | null)[]) {
  const wanted = ids.filter((id) => id !== null);
  if (wanted.length === 0) return new Map<string, { id: string; name: string; bytes: number }>();
  const rows = await governanceDb(tx)
    .selectFrom('app.file')
    .select(['id', 'name', 'size_bytes'])
    .where('id', 'in', wanted)
    .where('erased_at', 'is', null)
    .execute();
  return new Map(
    rows.map((row) => [row.id, { id: row.id, name: row.name, bytes: Number(row.size_bytes) }]),
  );
}

const UNKEPT = ['title', 'summary'] as const;

const written = (input: PolicyInput) => ({
  title: input.title,
  summary: input.summary,
  category: input.category,
  owner_id: input.ownerId,
  board_id: input.boardId,
  review_months: input.reviewMonths,
  next_review_on: input.nextReviewOn,
  staff_read: input.staffRead,
  trustees_read: input.trusteesRead,
});

const hasNeed: Record<PolicyNeed, (row: PolicyRow) => boolean> = {
  review: (row) => row.reviewDue,
  draft: (row) => row.draft !== null,
  none_in_force: (row) => row.inForce === null,
  unread: (row) => row.read < row.asked,
};

export function policyHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function findPolicy(tx: Tx, policyId: string, lock = false): Promise<PolicyRecord> {
    const query = selectPolicies(tx).where('id', '=', policyId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function currentPolicy(tx: Tx, policyId: string): Promise<PolicyRecord> {
    const policy = await findPolicy(tx, policyId, true);
    if (policy.retired_on !== null) throw deps.refuse(409, governanceRefusals.policyRetired);
    return policy;
  }

  /** Rows for these policies, with the versions and readings they rest on. */
  async function rowsFor(tx: Tx, policies: readonly PolicyRecord[], today: string) {
    const [versions, members, owners, boards] = await Promise.all([
      selectVersions(tx).execute(),
      deps.members(tx),
      ownerNames(
        deps,
        tx,
        policies.map((policy) => policy.owner_id),
      ),
      groupNames(
        tx,
        policies.map((policy) => policy.board_id),
      ),
    ]);
    const byPolicy = grouped(versions);
    const standings = new Map(
      policies.map((policy) => [policy.id, standingOf(byPolicy.get(policy.id) ?? [], today)]),
    );
    const readings = await readingsOf(
      tx,
      [...standings.values()].flatMap(({ inForce }) => (inForce === undefined ? [] : [inForce.id])),
    );
    const readers = new Map<string, Map<string, Date>>();
    for (const reading of readings) {
      const of = readers.get(reading.policy_version_id) ?? new Map<string, Date>();
      of.set(reading.membership_id, reading.created_at);
      readers.set(reading.policy_version_id, of);
    }
    const soon = addDays(today, POLICY_WARNING_DAYS);
    return policies.map((policy) => {
      const { inForce, coming, draft } = standings.get(policy.id) ?? standingOf([], today);
      const read = readers.get(inForce?.id ?? '') ?? new Map<string, Date>();
      // Nobody is asked to read a policy that has nothing in force or is retired.
      const asked =
        inForce === undefined || policy.retired_on !== null
          ? []
          : members.filter((member) => isAsked(policy, member));
      const row: PolicyRow = {
        id: policy.id,
        title: policy.title,
        category: policy.category,
        owner: owners(policy.owner_id),
        board: boards(policy.board_id),
        inForce: dates(inForce),
        coming: dates(coming),
        draft: draft?.number ?? null,
        nextReviewOn: policy.next_review_on,
        reviewDue:
          policy.retired_on === null &&
          policy.next_review_on !== null &&
          policy.next_review_on <= soon,
        asked: asked.length,
        read: asked.filter((member) => read.has(member.id)).length,
        retiredOn: policy.retired_on,
      };
      return { policy, row, asked, read, versions: byPolicy.get(policy.id) ?? [] };
    });
  }

  async function listPolicies({ tx, input }: Args<{ query: PolicyQuery }>): Promise<PolicyList> {
    const { query } = input;
    const [today, policies] = await Promise.all([
      todayFor(deps, tx),
      selectPolicies(tx).orderBy('title').orderBy('id').execute(),
    ]);
    const all = await rowsFor(tx, policies, today);
    const current = all.filter(({ row }) => row.retiredOn === null);
    const wantRetired = query.state === 'retired';
    const shown = pageOf(
      (wantRetired ? all.filter(({ row }) => row.retiredOn !== null) : current)
        .filter(
          ({ row, policy }) =>
            matches(query.search, row.title, row.category, policy.summary) &&
            (query.category === undefined || row.category === query.category) &&
            (query.need === undefined || hasNeed[query.need](row)),
        )
        .map(({ row }) => row),
      POLICY_PAGE_SIZE,
      query.page,
    );
    const count = (need: PolicyNeed) => current.filter(({ row }) => hasNeed[need](row)).length;
    const sum = (pick: (row: PolicyRow) => number) =>
      current.reduce((total, { row }) => total + pick(row), 0);
    return {
      today,
      policies: shown.shown,
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
      figures: {
        current: current.length,
        retired: all.length - current.length,
        review: count('review'),
        draft: count('draft'),
        noneInForce: count('none_in_force'),
        unread: count('unread'),
        asked: sum((row) => row.asked),
        read: sum((row) => row.read),
      },
      categories: [...new Set(all.map(({ row }) => row.category))].sort((a, b) =>
        a.localeCompare(b, LANGUAGE),
      ),
    };
  }

  async function readPolicyRecord(tx: Tx, policyId: string): Promise<Policy> {
    const today = await todayFor(deps, tx);
    const [built] = await rowsFor(tx, [await findPolicy(tx, policyId)], today);
    if (built === undefined) throw deps.notFound();
    const { policy, row, asked, read, versions } = built;
    const decisionIds = versions.flatMap((v) => (v.decision_id === null ? [] : [v.decision_id]));
    const [words, files, names, decisions] = await Promise.all([
      governanceDb(tx)
        .selectFrom('governance.policy_version')
        .select(['id', 'body'])
        .where('policy_id', '=', policyId)
        .execute(),
      filesOf(
        tx,
        versions.map((version) => version.file_id),
      ),
      ownerNames(
        deps,
        tx,
        versions.map((version) => version.approved_by),
      ),
      decisionIds.length === 0
        ? []
        : governanceDb(tx)
            .selectFrom('governance.decision_record')
            .select(['id', 'title'])
            .where('id', 'in', decisionIds)
            .execute(),
    ]);
    const bodies = new Map(words.map((word) => [word.id, word.body]));
    const titles = new Map(decisions.map((decision) => [decision.id, decision.title]));
    return {
      ...row,
      today,
      updatedAt: iso(policy.updated_at),
      summary: policy.summary,
      reviewMonths: policy.review_months,
      staffRead: policy.staff_read,
      trusteesRead: policy.trustees_read,
      versions: versions
        .map((version): PolicyVersion => ({
          id: version.id,
          number: version.number,
          body: bodies.get(version.id) ?? '',
          file: version.file_id === null ? null : (files.get(version.file_id) ?? null),
          changeNote: version.change_note,
          approvedOn: version.approved_on,
          approvedBy: names(version.approved_by)?.name ?? null,
          effectiveOn: version.effective_on,
          decision:
            version.decision_id === null
              ? null
              : { id: version.decision_id, name: titles.get(version.decision_id) ?? '' },
          updatedAt: iso(version.updated_at),
        }))
        .reverse(),
      readers: asked
        .map((member) => {
          const at = read.get(member.id);
          return {
            membershipId: member.id,
            name: member.name,
            trustee: member.trustee && !member.staff,
            readAt: at === undefined ? null : iso(at),
          };
        })
        .sort(
          (a, b) =>
            Number(a.readAt !== null) - Number(b.readAt !== null) ||
            (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE),
        ),
    };
  }

  const getPolicy = ({ tx, input }: Args<PolicyParams>): Promise<Policy> =>
    readPolicyRecord(tx, input.params.policyId);

  async function createPolicy({
    tx,
    context,
    input,
  }: Args<{ body: PolicyInput }>): Promise<Policy> {
    const actor = context.membership.id;
    await checkNamed(deps, tx, field, input.body);
    const values = written(input.body);
    const { id } = await governanceDb(tx)
      .insertInto('governance.policy')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.policy.added',
      entityId: id,
      changes: changesBetween('governance.policy', {}, values, UNKEPT),
    });
    return readPolicyRecord(tx, id);
  }

  async function updatePolicy({
    tx,
    context,
    input,
  }: Args<PolicyParams & { body: PolicyInput }>): Promise<Policy> {
    const { policyId } = input.params;
    const found = await currentPolicy(tx, policyId);
    await checkNamed(deps, tx, field, input.body, found);
    const values = written(input.body);
    const changes = changesBetween('governance.policy', { ...found }, values, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await governanceDb(tx)
        .updateTable('governance.policy')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', policyId)
        .execute();
      await context.audit.record({
        action: 'governance.policy.changed',
        entityId: policyId,
        changes,
      });
    }
    return readPolicyRecord(tx, policyId);
  }

  const draftOf = (tx: Tx, policyId: string) =>
    governanceDb(tx)
      .selectFrom('governance.policy_version')
      .select(['id', 'body', 'file_id'])
      .where('policy_id', '=', policyId)
      .where('approved_at', 'is', null)
      .executeTakeFirst();

  /** A file staff uploaded: clean, kept and linked to nothing yet. */
  async function checkFile(tx: Tx, fileId: string): Promise<void> {
    const row = await governanceDb(tx)
      .selectFrom('app.file')
      .select('id')
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where('linked_at', 'is', null)
      .where('erased_at', 'is', null)
      .executeTakeFirst();
    if (row === undefined) throw field('fileId', governanceMessages.policyFile);
  }

  async function savePolicyDraft({
    tx,
    context,
    input,
  }: Args<PolicyParams & { body: PolicyDraft }>): Promise<Policy> {
    const { policyId } = input.params;
    const { body, fileId, changeNote } = input.body;
    const actor = context.membership.id;
    await currentPolicy(tx, policyId);
    const draft = await draftOf(tx, policyId);
    if (fileId !== null && fileId !== draft?.file_id) await checkFile(tx, fileId);
    const values = { body, file_id: fileId, change_note: changeNote, updated_by: actor };
    const db = governanceDb(tx);
    try {
      if (draft === undefined) {
        const last = await db
          .selectFrom('governance.policy_version')
          .select((eb) => eb.fn.max<number | null>('number').as('number'))
          .where('policy_id', '=', policyId)
          .executeTakeFirst();
        await db
          .insertInto('governance.policy_version')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            policy_id: policyId,
            number: (last?.number ?? 0) + 1,
            ...values,
            created_by: actor,
          }))
          .execute();
      } else {
        await db
          .updateTable('governance.policy_version')
          .set(values)
          .where('id', '=', draft.id)
          .execute();
      }
    } catch (error) {
      if (isTaken(error)) throw field('fileId', governanceMessages.policyFile);
      throw error;
    }
    await context.audit.record({
      action: 'governance.policy.draft_saved',
      entityId: policyId,
      changes: {
        'governance.policy_version.body': {},
        'governance.policy_version.file_id': { before: draft?.file_id ?? null, after: fileId },
      },
    });
    return readPolicyRecord(tx, policyId);
  }

  async function discardPolicyDraft({ tx, context, input }: Args<PolicyParams>): Promise<Policy> {
    const { policyId } = input.params;
    await currentPolicy(tx, policyId);
    const draft = await draftOf(tx, policyId);
    if (draft !== undefined) {
      await governanceDb(tx)
        .deleteFrom('governance.policy_version')
        .where('id', '=', draft.id)
        .execute();
      await context.audit.record({
        action: 'governance.policy.draft_discarded',
        entityId: policyId,
      });
    }
    return readPolicyRecord(tx, policyId);
  }

  async function approvePolicy({
    tx,
    context,
    input,
  }: Args<PolicyParams & { body: PolicyApproval }>): Promise<Policy> {
    const { policyId } = input.params;
    const { approvedOn, effectiveOn, decisionId } = input.body;
    const policy = await currentPolicy(tx, policyId);
    const today = await todayFor(deps, tx);
    if (approvedOn > today) throw field('approvedOn', governanceMessages.approvedOn);
    const draft = await draftOf(tx, policyId);
    if (draft === undefined) throw deps.refuse(409, governanceRefusals.noDraft);
    if (draft.body === '' && draft.file_id === null) {
      throw deps.refuse(409, governanceMessages.wording);
    }
    const { last } = await governanceDb(tx)
      .selectFrom('governance.policy_version')
      .select((eb) => eb.cast<string | null>(eb.fn.max('approved_on'), 'text').as('last'))
      .where('policy_id', '=', policyId)
      .executeTakeFirstOrThrow();
    if (last !== null && approvedOn < last) {
      throw field('approvedOn', governanceMessages.approvedBeforeLast);
    }
    if (decisionId !== null) {
      const decision = await governanceDb(tx)
        .selectFrom('governance.decision_record')
        .select('board_id')
        .where('id', '=', decisionId)
        .executeTakeFirst();
      if (decision === undefined || decision.board_id !== policy.board_id) {
        throw field('decisionId', governanceMessages.decision);
      }
    }
    const actor = context.membership.id;
    await governanceDb(tx)
      .updateTable('governance.policy_version')
      .set((eb) => ({
        approved_at: eb.fn<Date>('now'),
        approved_by: actor,
        approved_on: approvedOn,
        effective_on: effectiveOn,
        decision_id: decisionId,
        updated_by: actor,
      }))
      .where('id', '=', draft.id)
      .execute();
    // Approving a version is its review: the next is the policy's usual time later.
    const nextReview = addMonths(approvedOn, policy.review_months);
    await governanceDb(tx)
      .updateTable('governance.policy')
      .set({ next_review_on: nextReview, updated_by: actor })
      .where('id', '=', policyId)
      .execute();
    await context.audit.record({
      action: 'governance.policy.approved',
      entityId: policyId,
      changes: {
        'governance.policy_version.approved_on': { after: approvedOn },
        'governance.policy_version.effective_on': { after: effectiveOn },
        'governance.policy_version.decision_id': { after: decisionId },
        'governance.policy.next_review_on': { before: policy.next_review_on, after: nextReview },
      },
    });
    return readPolicyRecord(tx, policyId);
  }

  async function retirePolicy({ tx, context, input }: Args<PolicyParams>): Promise<Policy> {
    const { policyId } = input.params;
    const found = await findPolicy(tx, policyId, true);
    if (found.retired_on === null) {
      const today = await todayFor(deps, tx);
      await governanceDb(tx)
        .updateTable('governance.policy')
        .set({ retired_on: today, updated_by: context.membership.id })
        .where('id', '=', policyId)
        .execute();
      await context.audit.record({
        action: 'governance.policy.retired',
        entityId: policyId,
        changes: { 'governance.policy.retired_on': { before: null, after: today } },
      });
    }
    return readPolicyRecord(tx, policyId);
  }

  async function listPolicyDecisions({ tx, input }: Args<PolicyParams>) {
    const policy = await findPolicy(tx, input.params.policyId);
    if (policy.board_id === null) return { decisions: [] };
    const rows = await governanceDb(tx)
      .selectFrom('governance.decision_record')
      .select((eb) => ['id', 'title', eb.cast<string>('decided_on', 'text').as('decided_on')])
      .where('board_id', '=', policy.board_id)
      .orderBy('decided_on', 'desc')
      .orderBy('id')
      .limit(50)
      .execute();
    return {
      decisions: rows.map((row) => ({ id: row.id, title: row.title, decidedOn: row.decided_on })),
    };
  }

  async function uploadPolicyFile({
    context,
    input,
  }: FileArgs<{ body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    return stored.file;
  }

  /** The file a replayed upload stored, while it is still clean and kept. */
  async function replayPolicyFile(tx: Tx, fileId: string): Promise<FileView | undefined> {
    const row = await governanceDb(tx)
      .selectFrom('app.file')
      .select(['id', 'name', 'content_type', 'size_bytes', 'created_at'])
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where('erased_at', 'is', null)
      .executeTakeFirst();
    const type = fileTypes.find((candidate) => candidate === row?.content_type);
    if (row === undefined || type === undefined) return undefined;
    return {
      id: row.id,
      name: row.name,
      type,
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
    };
  }

  async function downloadPolicyVersion({
    tx,
    context,
    input,
  }: FileArgs<{ params: { policyId: string; versionId: string } }>) {
    const version = await governanceDb(tx)
      .selectFrom('governance.policy_version')
      .select('file_id')
      .where('id', '=', input.params.versionId)
      .where('policy_id', '=', input.params.policyId)
      .executeTakeFirst();
    const file = version?.file_id ?? null;
    if (file === null) throw deps.notFound();
    return context.files.send(file, { audit: true });
  }

  /** Policies in force and not retired, as `reader` sees them. */
  async function libraryFor(tx: Tx, context: GovernanceContext) {
    const reader = context.membership.id;
    const [today, policies, versions, members] = await Promise.all([
      todayFor(deps, tx),
      selectPolicies(tx).where('retired_on', 'is', null).orderBy('title').orderBy('id').execute(),
      selectVersions(tx).where('approved_at', 'is not', null).execute(),
      deps.members(tx),
    ]);
    const byPolicy = grouped(versions);
    const me = members.find((member) => member.id === reader) ?? { staff: false, trustee: false };
    const readings = await governanceDb(tx)
      .selectFrom('governance.policy_reading')
      .select(['policy_version_id', 'created_at'])
      .where('membership_id', '=', reader)
      .execute();
    const readAt = new Map(readings.map((row) => [row.policy_version_id, iso(row.created_at)]));
    return policies.flatMap((policy) => {
      const { inForce } = standingOf(byPolicy.get(policy.id) ?? [], today);
      const effectiveOn = inForce?.effective_on ?? null;
      if (inForce === undefined || effectiveOn === null) return [];
      const entry: LibraryPolicy = {
        id: policy.id,
        title: policy.title,
        summary: policy.summary,
        category: policy.category,
        versionId: inForce.id,
        number: inForce.number,
        effectiveOn,
        asked: isAsked(policy, me),
        readAt: readAt.get(inForce.id) ?? null,
      };
      return [{ entry, version: inForce }];
    });
  }

  async function getPolicyLibrary({ tx, context }: Args<unknown>): Promise<PolicyLibrary> {
    return { policies: (await libraryFor(tx, context)).map(({ entry }) => entry) };
  }

  async function libraryEntry(tx: Tx, context: GovernanceContext, policyId: string) {
    const found = (await libraryFor(tx, context)).find(({ entry }) => entry.id === policyId);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function readPolicy({ tx, context, input }: Args<PolicyParams>): Promise<PolicyToRead> {
    const { entry, version } = await libraryEntry(tx, context, input.params.policyId);
    const { body } = await governanceDb(tx)
      .selectFrom('governance.policy_version')
      .select('body')
      .where('id', '=', version.id)
      .executeTakeFirstOrThrow();
    const files = await filesOf(tx, [version.file_id]);
    return {
      ...entry,
      body,
      file: version.file_id === null ? null : (files.get(version.file_id) ?? null),
      changeNote: version.change_note,
    };
  }

  async function downloadPolicy({ tx, context, input }: FileArgs<PolicyParams>) {
    const { version } = await libraryEntry(tx, context, input.params.policyId);
    if (version.file_id === null) throw deps.notFound();
    return context.files.send(version.file_id, { audit: true });
  }

  async function confirmPolicyRead({
    tx,
    context,
    input,
  }: Args<PolicyParams & { body: PolicyRead }>): Promise<PolicyToRead> {
    const { entry } = await libraryEntry(tx, context, input.params.policyId);
    // A new version may have come into force since they opened the page.
    if (entry.versionId !== input.body.versionId) {
      throw deps.refuse(409, governanceRefusals.notInForce);
    }
    if (entry.readAt === null) {
      await governanceDb(tx)
        .insertInto('governance.policy_reading')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          policy_version_id: entry.versionId,
          membership_id: context.membership.id,
        }))
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'policy_version_id', 'membership_id']).doNothing(),
        )
        .execute();
      await context.audit.record({
        action: 'governance.policy.read_confirmed',
        entityId: entry.id,
        changes: { 'governance.policy_reading.policy_version_id': { after: entry.versionId } },
      });
    }
    return readPolicy({ tx, context, input });
  }

  return {
    listPolicies,
    getPolicy,
    createPolicy,
    updatePolicy,
    savePolicyDraft,
    discardPolicyDraft,
    approvePolicy,
    retirePolicy,
    listPolicyDecisions,
    uploadPolicyFile,
    replayPolicyFile,
    downloadPolicyVersion,
    getPolicyLibrary,
    readPolicy,
    downloadPolicy,
    confirmPolicyRead,
  };
}
