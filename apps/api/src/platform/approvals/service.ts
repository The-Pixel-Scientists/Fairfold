// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The workflow service a handler reaches as `context.workflow` (ADR 0038):
// ask for an approval, decide it, withdraw it and read where it stands, all in
// the request's own tenant transaction, so a module's change and its request
// commit or roll back together. The tenant is the transaction's and the actor
// the session's membership; nothing here takes either as an argument (rule 6).
//
// The domain package's functions decide who may do what, and the database
// triggers decide it again. A decision that settles a step closes the request
// in the deciding member's own call (rule 9); nothing here runs on a timer,
// and the module still makes its own named transition afterwards.

import { idSchema } from '@pixel-scientists/domain';
import {
  convert,
  currencyOf,
  DECIDING,
  isCustomRole,
  moduleOn,
  roles,
  type Currency,
  type ModuleId,
  type Permission,
} from '@pixel-scientists/domain/platform';
import {
  approvalsReceived,
  approverFloor,
  authorityBands,
  checkApprovalDecision,
  holdsAuthority,
  MAX_APPROVERS,
  pinAuthority,
  requestAuthoritySchema,
  stepOutcome,
  tenantVersionProblems,
  workflowConfigEntityType,
  workflowDefinitionSchema,
  type ApprovalDecision,
  type ApprovalPage,
  type ApprovalRequest,
  type ApprovalRequestDetail,
  type ApprovalSettings,
  type ApprovalStep,
  type ApprovalStepSetting,
  type AuthorityAnswer,
  type DecisionState,
  type Governed,
  type GovernedAction,
  type Holdings,
  type Member,
  type RequestAuthority,
  type RequestState,
} from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import type { RequestAudit, RequestSession } from '../../context.ts';
import type { TenantTransaction } from '../../database.ts';
import { STEP_UP_WINDOW_MS } from '../../policy/index.ts';
import { insertConfigVersion } from '../config-versions.ts';
import { membersWith } from '../members.ts';
import { memberNames } from '../members/names.ts';
import { listOwnRoles } from '../team/own-roles.ts';
import { listTeamNames } from '../teams/read.ts';
import { ApiError } from '../../problems.ts';
import { AS_SHIPPED, type LastChange } from '../../routes/stale.ts';
import type { ApprovalKind, Reader } from './kinds.ts';
import { databaseRefusal, refusal, type Refusal } from './problems.ts';
import type { ApprovalTables } from './tables.ts';

/**
 * When an organisation last changed how many approvers a workflow needs, from
 * its newest version. Version 1 is the workflow as shipped, which is stored
 * when somebody first asks for an approval, not when anyone changes a number.
 */
const approversChangedAt = (
  newest: { readonly version: number; readonly created_at: Date } | undefined,
): Date => (newest === undefined || newest.version === 1 ? AS_SHIPPED : newest.created_at);

/**
 * The same for the workflow the body names. A version is never changed, so
 * there is no row to hold: two saves at once both write the next version, and
 * the database takes only one.
 */
export const approversChange: { lastChange: LastChange } = {
  lastChange: async (tx, _params, body) =>
    approversChangedAt(
      await tx
        .$extendTables<ApprovalTables>()
        .selectFrom('app.workflow_definition_version as v')
        .innerJoin('app.workflow_definition as d', (join) =>
          join.onRef('d.id', '=', 'v.definition_id').onRef('d.tenant_id', '=', 'v.tenant_id'),
        )
        .select(['v.version', 'v.created_at'])
        .where('d.key', '=', (body as { readonly key: string }).key)
        .orderBy('v.version', 'desc')
        .limit(1)
        .executeTakeFirst(),
    ),
};

/** Most requests on a page, and how many the inbox reads and filters at once. */
const PAGE_SIZE = 50;
const BATCH_SIZE = 100;
/** A page that finds too few it may show in this many batches gives its cursor back instead. */
const MAX_BATCHES = 5;

/** What the service needs of the request it serves. */
export interface WorkflowRequest {
  readonly tx: TenantTransaction;
  readonly session: Pick<RequestSession, 'userId' | 'recentAuthAt'>;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<Permission> };
  readonly audit: RequestAudit;
  readonly requestId: string;
}

/** Publishes `platform.approval_decided.v1` in the transaction. */
export type PublishDecided = (
  tx: TenantTransaction,
  data: { requestId: string; outcome: 'approved' | 'rejected'; decidedAt: string },
  by: { requestId: string; membershipId: string },
) => Promise<void>;

export type Decision =
  | { readonly outcome: 'approve' }
  | {
      readonly outcome: 'reject';
      readonly reasonCode: NonNullable<ApprovalDecision['reasonCode']>;
    };

/**
 * Governance's delegated authority, as the platform asks it (#329): the
 * rules in force for an action that cover an amount in the base currency,
 * and the names of boards for the screens. The API hands Governance's own
 * functions in; the platform never reads its tables.
 */
export interface DelegatedAuthority {
  answer(
    tx: TenantTransaction,
    action: GovernedAction,
    amountMinor: number,
  ): Promise<AuthorityAnswer>;
  boardNames(tx: TenantTransaction, ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

export type WithdrawalReason = Exclude<
  NonNullable<ApprovalRequest['closeReason']>,
  'requester_removed'
>;

export interface RequestWorkflow {
  /**
   * Asks for a step of a workflow the module ships, as the session's member,
   * and returns the request's id for the module's link table. A step the
   * module does not ship is the module's bug, so it throws a server error.
   */
  request(input: {
    definitionKey: string;
    stepId: string;
    /** The party the subject is about, where it is a person (ADR 0027). */
    subjectPartyId?: string;
    /**
     * The action and amount, where the organisation's delegated authority
     * governs it (#329). With Governance on and a rule for the action, only
     * the rule's holders may decide, as many as it asks; with rules and none
     * covering the amount, the request is refused.
     */
    governed?: Governed;
  }): Promise<string>;
  /**
   * Records the session member's decision, and closes the request if it
   * settled the step. From the platform's own decide route (`inbox`), a
   * request whose module decides it itself is refused: only the module's
   * route also does the module's part.
   */
  decide(
    requestId: string,
    decision: Decision,
    options?: { readonly inbox?: boolean },
  ): Promise<ApprovalRequestDetail>;
  /** The requester's own withdrawal of a pending request. */
  withdraw(requestId: string, reasonCode: WithdrawalReason): Promise<ApprovalRequestDetail>;
  /** Where a request stands, if the member reaches its subject; a 404 otherwise. */
  state(requestId: string): Promise<ApprovalRequestDetail>;
  /** state(), and a `platform.approval.viewed` event where the definition makes reading sensitive. */
  read(requestId: string): Promise<ApprovalRequestDetail>;
  /**
   * Whether the member may decide each pending request now, by id, and why
   * not: the same answer `decide` and the inbox give, for a tool's own
   * pages (#1187). One that is closed, or that they don't reach, is left out.
   */
  standing(requestIds: readonly string[]): Promise<ReadonlyMap<string, 'may_decide' | Refusal>>;
  /** The pending requests the member may decide, or made, oldest first. */
  list(view: 'to_decide' | 'mine', cursor?: string): Promise<ApprovalPage>;
  /** Each step of the workflows that are on, with the count the organisation has set. */
  /**
   * What the organisation's delegated authority says about an action and an
   * amount, without asking anyone (#334): null where nothing governs it
   * (Governance off, or no rule for the action), `none` where rules exist
   * and none in force covers the amount, otherwise the authority a request
   * would keep. A tool that settles a governed matter without a request,
   * such as an award its recorder holds the authority for, asks here first.
   */
  authority(governed: Governed): Promise<RequestAuthority | null | 'none'>;
  /** Whether a member holds an authority now, by their roles and teams. */
  holds(membershipId: string, authority: RequestAuthority): Promise<boolean>;
  /** Which of these members hold a request's authority now: all of them where it has none. */
  holdersAmong(requestId: string, membershipIds: readonly string[]): Promise<readonly string[]>;
  /** Who holds an authority, by name as each reads now, for the screens. */
  describeAuthority(authority: RequestAuthority): Promise<NonNullable<AuthorityNames>>;
  settings(): Promise<ApprovalSettings>;
  /**
   * Sets how many approvers a step needs from now on, as the workflow's next
   * version. Requests already made keep their count (rule 7). A count the
   * step already has changes nothing.
   */
  setApprovers(input: {
    key: string;
    stepId: string;
    approvers: number;
  }): Promise<ApprovalSettings>;
}

export type WorkflowService = (request: WorkflowRequest) => RequestWorkflow;

type AuthorityNames = ApprovalRequestDetail['authority'];

/** A request's `requested_at` as the database writes it, so a page boundary loses no microseconds. */
const cursorSchema = z.tuple([
  z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?[+-]\d\d(?::?\d\d)?$/),
  idSchema,
]);

type Cursor = z.infer<typeof cursorSchema>;

function readCursor(cursor: string): Cursor {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError(400, 'The page marker is not valid. Start again from the first page.', {
      reason: 'bad_cursor',
    });
  }
}

const writeCursor = (cursor: Cursor): string =>
  Buffer.from(JSON.stringify(cursor)).toString('base64url');

const moduleOf = (key: string): ModuleId => key.split('.')[0] as ModuleId;

interface RequestRow {
  readonly id: string;
  readonly definition_key: string;
  readonly definition_version_id: string;
  readonly step_id: string;
  readonly required_approvals: number;
  readonly status: ApprovalRequest['status'];
  readonly requested_by: string;
  readonly requested_at: Date;
  readonly due_at: Date | null;
  readonly closed_at: Date | null;
  readonly close_reason: ApprovalRequest['closeReason'];
  readonly authority: unknown;
}

interface DecisionRow {
  readonly request_id: string;
  readonly decided_by: string;
  readonly outcome: ApprovalDecision['outcome'];
  readonly reason_code: ApprovalDecision['reasonCode'];
  readonly decided_at: Date;
}

/** A request the member reaches, with what the checks need. */
interface Loaded {
  readonly row: RequestRow;
  readonly kind: ApprovalKind;
  readonly step: ApprovalStep;
  readonly subjectId: string;
  readonly decisions: readonly DecisionRow[];
}

const REQUEST_COLUMNS = [
  'id',
  'definition_key',
  'definition_version_id',
  'step_id',
  'required_approvals',
  'status',
  'requested_by',
  'requested_at',
  'due_at',
  'closed_at',
  'close_reason',
  'authority',
] as const;

const requestState = (row: RequestRow): RequestState => ({
  status: row.status,
  requestedBy: row.requested_by,
  requiredApprovals: row.required_approvals,
});

const decisionStates = (decisions: readonly DecisionRow[]): DecisionState[] =>
  decisions.map(({ decided_by, outcome }) => ({ decidedBy: decided_by, outcome }));

/** A decision on a step that is settled reads as one, and on a withdrawn request as a closed one. */
function refusedAs(reason: Refusal, status: RequestRow['status']): Refusal {
  return reason === 'request_closed' && status !== 'withdrawn' ? 'step_complete' : reason;
}

/** The service for the shipped workflows `kinds`, each checked once here. */
export function createWorkflowService(
  kinds: readonly ApprovalKind[],
  publishDecided: PublishDecided,
  delegated?: DelegatedAuthority,
): WorkflowService {
  const byKey = new Map<string, ApprovalKind>();
  for (const kind of kinds) {
    const { key, version } = workflowDefinitionSchema.parse(kind.definition);
    if (version !== 1 || byKey.has(key)) {
      throw new Error(`Workflow ${key} must be shipped once, at version 1.`);
    }
    byKey.set(key, kind);
  }

  return ({ tx, session, membership, audit, requestId }) => {
    const db = tx.$extendTables<ApprovalTables>();
    const reader: Reader = { userId: session.userId, membershipId: membership.id };
    const member: Member = { membershipId: membership.id, permissions: membership.permissions };
    const stepOf = (key: string, stepId: string) =>
      byKey.get(key)?.definition.approvalSteps.find(({ id }) => id === stepId);

    /** Each switchable module's stored switch for the tenant. */
    async function switches(): Promise<Map<string, boolean>> {
      const rows = await db.selectFrom('app.tenant_module').select(['module', 'enabled']).execute();
      return new Map(rows.map(({ module, enabled }) => [module, enabled]));
    }

    /** The keys of the shipped workflows whose module is on for the tenant. */
    async function keysOn(): Promise<string[]> {
      const stored = await switches();
      return [...byKey.keys()].filter((key) => moduleOn(moduleOf(key), stored.get(moduleOf(key))));
    }

    /** The roles and teams a member holds now. */
    async function holdingsOf(membershipId: string): Promise<Holdings> {
      const own = await db
        .selectFrom('app.membership')
        .select('roles')
        .where('id', '=', membershipId)
        .executeTakeFirst();
      const teams = await db
        .selectFrom('app.team_member')
        .select('team_id')
        .where('membership_id', '=', membershipId)
        .where('removed_at', 'is', null)
        .execute();
      return { roles: own?.roles ?? [], teamIds: teams.map(({ team_id }) => team_id) };
    }

    /** The session member's, read once. */
    let held: Promise<Holdings> | undefined;
    const holdings = (): Promise<Holdings> => (held ??= holdingsOf(membership.id));

    const authorityOf = (row: RequestRow): RequestAuthority | null =>
      row.authority === null ? null : requestAuthoritySchema.parse(row.authority);

    /** The session member's own person record, read once. */
    let self: Promise<string | null> | undefined;
    const ownParty = (): Promise<string | null> =>
      (self ??= db
        .selectFrom('party.person')
        .select('id')
        .where('user_id', '=', session.userId)
        .executeTakeFirst()
        .then((row) => row?.id ?? null));

    /** Whether the subject is about the member, or pays them. */
    async function concernsSelf(kind: ApprovalKind, subjectId: string): Promise<boolean> {
      const { subjects } = kind;
      if (!('partyId' in subjects) && !('pays' in subjects)) return false;
      const own = await ownParty();
      if (own === null) return false;
      if ((await subjects.partyId?.(tx, subjectId)) === own) return true;
      return (await subjects.pays?.(tx, subjectId, own)) ?? false;
    }

    /**
     * Whether the member may decide the request, by its step and its
     * delegated authority. Nobody decides what is about themselves, whoever
     * asked for it.
     */
    const mayDecide = async ({
      kind,
      step,
      row,
      subjectId,
      decisions,
    }: Loaded): Promise<{ allowed: true } | { allowed: false; reason: Refusal }> => {
      const checked = checkApprovalDecision(
        step,
        requestState(row),
        decisionStates(decisions),
        member,
      );
      if (!checked.allowed) return checked;
      if (!holdsAuthority(authorityOf(row), await holdings())) {
        return { allowed: false, reason: 'not_holder' };
      }
      return (await concernsSelf(kind, subjectId))
        ? { allowed: false, reason: 'own_interest' }
        : { allowed: true };
    };

    /**
     * The authority a governed request keeps, from the organisation's rules:
     * null where Governance is off, the API has no rules to ask, or the
     * organisation has none for the action.
     */
    async function authorityFor(governed: Governed): Promise<RequestAuthority | null> {
      const pinned = await answerFor(governed);
      if (pinned === 'none') throw refusal('no_authority');
      return pinned;
    }

    /** The organisation's base currency, which its rules' ceilings are in. */
    async function baseCurrency(): Promise<Currency> {
      const tenant = await db
        .selectFrom('app.tenant')
        .select('base_currency')
        .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
        .executeTakeFirst();
      return currencyOf(tenant?.base_currency ?? 'GBP');
    }

    /** As authorityFor(), with `none` answered rather than refused. */
    async function answerFor(governed: Governed): Promise<RequestAuthority | null | 'none'> {
      if (
        delegated === undefined ||
        !moduleOn('governance', (await switches()).get('governance'))
      ) {
        return null;
      }
      const base = await baseCurrency();
      const currency = governed.currency === undefined ? base : currencyOf(governed.currency);
      let amountMinor = governed.amountMinor;
      if (currency !== base) {
        const rate = await db
          .selectFrom('app.exchange_rate')
          .select('rate')
          .where('currency', '=', currency)
          .where('base_currency', '=', base)
          .where('effective_on', '<=', (eb) =>
            eb.cast<Date>(eb.val(new Date().toISOString().slice(0, 10)), 'date'),
          )
          .orderBy('effective_on', 'desc')
          .orderBy('created_at', 'desc')
          .limit(1)
          .executeTakeFirst();
        if (rate === undefined) throw refusal('no_rate');
        amountMinor = convert({ amountMinor, currency }, rate.rate, base).amountMinor;
      }
      return pinAuthority(await delegated.answer(tx, governed.action, amountMinor));
    }

    /** Who holds a request's authority, by name as each reads now, for the screens. */
    async function authorityNames(
      authority: RequestAuthority | null,
    ): Promise<ApprovalRequestDetail['authority']> {
      if (authority === null) return null;
      const teams =
        authority.teams.length === 0
          ? new Map<string, string>()
          : new Map((await listTeamNames(tx)).map(({ id, name }) => [id, name]));
      const boards =
        authority.boards.length === 0 || delegated === undefined
          ? new Map<string, string>()
          : await delegated.boardNames(tx, authority.boards);
      const own = authority.roles.some(isCustomRole)
        ? new Map((await listOwnRoles(tx)).map(({ id, name }) => [id, name]))
        : new Map<string, string>();
      const roleName = (code: string) =>
        Object.hasOwn(roles, code)
          ? roles[code as keyof typeof roles].label
          : (own.get(code) ?? 'A role no longer on record');
      return {
        approvers: authority.approvers,
        roles: authority.roles.map(roleName),
        teams: authority.teams.map((id) => teams.get(id) ?? 'A team no longer on record'),
        boards: authority.boards.map((id) => boards.get(id) ?? 'A board no longer on record'),
      };
    }

    const decisionsOf = (ids: readonly string[]): Promise<DecisionRow[]> =>
      ids.length === 0
        ? Promise.resolve([])
        : db
            .selectFrom('app.approval_decision')
            .select(['request_id', 'decided_by', 'outcome', 'reason_code', 'decided_at'])
            .where('request_id', 'in', ids)
            .orderBy('decided_at')
            .orderBy('id')
            .execute();

    /**
     * The request, if it exists in this tenant, its workflow is shipped and
     * on, and the member reaches its subject. Anything else reads as missing.
     * With `lock`, the row stays locked until the transaction ends, so
     * decisions on it are taken one at a time.
     */
    async function load(id: string, lock = false): Promise<Loaded | undefined> {
      if (!idSchema.safeParse(id).success) return undefined;
      const query = db
        .selectFrom('app.approval_request')
        .select(REQUEST_COLUMNS)
        .where('id', '=', id);
      const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
      const kind = row && byKey.get(row.definition_key);
      const step = row && stepOf(row.definition_key, row.step_id);
      if (!row || !kind || !step || !(await keysOn()).includes(row.definition_key)) {
        return undefined;
      }
      const subjectId = (await kind.subjects.reach(tx, reader, [id])).get(id);
      if (subjectId === undefined) return undefined;
      return { row, kind, step, subjectId, decisions: await decisionsOf([id]) };
    }

    const loadOrThrow = async (id: string, lock = false): Promise<Loaded> =>
      (await load(id, lock)) ?? Promise.reject(refusal('not_found'));

    type Names = ReadonlyMap<string, string | null>;

    const summary = (
      row: RequestRow,
      subjectId: string,
      decisions: readonly DecisionRow[],
      names: Names,
    ) =>
      ({
        id: row.id,
        definitionKey: row.definition_key,
        definitionVersionId: row.definition_version_id,
        stepId: row.step_id,
        subjectId,
        status: row.status,
        requiredApprovals: row.required_approvals,
        approvals: approvalsReceived(requestState(row), decisionStates(decisions)),
        requestedBy: row.requested_by,
        requestedByName: names.get(row.requested_by) ?? null,
        requestedAt: row.requested_at.toISOString(),
        dueAt: row.due_at?.toISOString() ?? null,
        closedAt: row.closed_at?.toISOString() ?? null,
        closeReason: row.close_reason,
      }) satisfies ApprovalRequest;

    const detail = async (loaded: Loaded): Promise<ApprovalRequestDetail> => {
      const { row, subjectId, decisions } = loaded;
      const names = await memberNames(tx, [
        row.requested_by,
        ...decisions.map((d) => d.decided_by),
      ]);
      return {
        ...summary(row, subjectId, decisions, names),
        decisions: decisions.map((d) => ({
          decidedBy: d.decided_by,
          decidedByName: names.get(d.decided_by) ?? null,
          outcome: d.outcome,
          reasonCode: d.reason_code,
          decidedAt: d.decided_at.toISOString(),
        })),
        canDecide: (await mayDecide(loaded)).allowed,
        canWithdraw: row.status === 'pending' && row.requested_by === membership.id,
        authority: await authorityNames(authorityOf(row)),
      };
    };

    /** The party a subject is about, for the audit event, where its module says. */
    async function partyOf({ kind, subjectId }: Loaded): Promise<{ subjectPartyId?: string }> {
      const subjectPartyId = await kind.subjects.partyId?.(tx, subjectId);
      return subjectPartyId === undefined || subjectPartyId === null ? {} : { subjectPartyId };
    }

    /** Closes the request as the session's member; the database checks the closing again. */
    async function close(
      id: string,
      status: 'approved' | 'rejected' | 'withdrawn',
      closeReason: ApprovalRequest['closeReason'] = null,
    ): Promise<void> {
      try {
        await db
          .updateTable('app.approval_request')
          .set({ status, closed_by: membership.id, close_reason: closeReason })
          .where('id', '=', id)
          .where('status', '=', 'pending')
          .execute();
      } catch (error) {
        throw databaseRefusal(error) ?? error;
      }
    }

    const latestVersion = (key: string) =>
      db
        .selectFrom('app.workflow_definition_version as v')
        .innerJoin('app.workflow_definition as d', (join) =>
          join.onRef('d.id', '=', 'v.definition_id').onRef('d.tenant_id', '=', 'v.tenant_id'),
        )
        .select(['v.id', 'v.document', 'v.definition_id', 'v.version', 'v.created_at'])
        .where('d.key', '=', key)
        .orderBy('v.version', 'desc')
        .limit(1)
        .executeTakeFirst();

    /**
     * Stores the workflow as shipped as the tenant's version 1, the first
     * time one of its steps is asked for, so the request has a version to
     * pin (rule 7), with its configuration version (rule 10), which is its
     * record: the request's own audit event names the version it pinned.
     * The database takes it only from the session's own member. Two first
     * requests at once meet the unique key: the later one fails and is
     * asked again.
     */
    async function storeShipped(
      kind: ApprovalKind,
    ): Promise<{ id: string; document: unknown; definition_id: string }> {
      const document = workflowDefinitionSchema.parse(kind.definition);
      try {
        const definition =
          (await db
            .selectFrom('app.workflow_definition')
            .select('id')
            .where('key', '=', document.key)
            .executeTakeFirst()) ??
          (await db
            .insertInto('app.workflow_definition')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              key: document.key,
              created_by: membership.id,
            }))
            .returning('id')
            .executeTakeFirstOrThrow());
        const version = await db
          .insertInto('app.workflow_definition_version')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            definition_id: definition.id,
            version: 1,
            document: JSON.stringify(document),
            created_by: membership.id,
          }))
          .returning('id')
          .executeTakeFirstOrThrow();
        await insertConfigVersion(tx, membership.id, workflowConfigEntityType, definition.id, [
          { field: 'version', from: null, to: 1 },
          { field: 'shipped', from: null, to: true },
        ]);
        return { id: version.id, document, definition_id: definition.id };
      } catch (error) {
        throw databaseRefusal(error) ?? error;
      }
    }

    /** The subjects of `rows` the member reaches, from each workflow's own link table. */
    async function reachedBy(rows: readonly RequestRow[]): Promise<Map<string, string>> {
      const reached = new Map<string, string>();
      for (const key of new Set(rows.map((row) => row.definition_key))) {
        const ids = rows.filter((row) => row.definition_key === key).map(({ id }) => id);
        const found = await byKey.get(key)?.subjects.reach(tx, reader, ids);
        for (const [id, subjectId] of found ?? []) reached.set(id, subjectId);
      }
      return reached;
    }

    /** What the rules ask for a step's requests instead of its own number (#1154). */
    async function governedBy(
      action: GovernedAction | undefined,
    ): Promise<Pick<ApprovalStepSetting, 'authority'>> {
      if (
        action === undefined ||
        delegated === undefined ||
        !moduleOn('governance', (await switches()).get('governance'))
      ) {
        return {};
      }
      const bands = authorityBands(await delegated.answer(tx, action, 0));
      if (bands === null) return {};
      const [first] = bands;
      return {
        authority: {
          currency: await baseCurrency(),
          // A change of payment details has no amount, so the first band is all of it.
          bands:
            action === 'payment_details' && first !== undefined
              ? [{ ...first, upToMinor: null }]
              : bands,
        },
      };
    }

    async function settings(): Promise<ApprovalSettings> {
      const workflows: ApprovalSettings['workflows'] = [];
      // The step's own permission decides nothing without this one (#1190).
      const deciders = new Set(await membersWith(tx, DECIDING));
      for (const key of await keysOn()) {
        const shipped = workflowDefinitionSchema.parse(byKey.get(key)?.definition);
        const stored = await latestVersion(key);
        const current =
          stored === undefined ? shipped : workflowDefinitionSchema.parse(stored.document);
        const authority = await governedBy(byKey.get(key)?.governs);
        const holders = new Map<string, number>();
        for (const { id, permission } of shipped.approvalSteps) {
          const members = await membersWith(tx, permission);
          holders.set(id, members.filter((member) => deciders.has(member)).length);
        }
        workflows.push({
          key,
          version: current.version,
          updatedAt: approversChangedAt(stored).toISOString(),
          steps: shipped.approvalSteps.map((step) => ({
            id: step.id,
            label: step.label,
            approvers:
              current.approvalSteps.find(({ id }) => id === step.id)?.approvers ?? step.approvers,
            minApprovers: approverFloor(step),
            maxApprovers: MAX_APPROVERS,
            shippedApprovers: step.approvers,
            movesMoney: step.movesMoney,
            holders: holders.get(step.id) ?? 0,
            ...authority,
          })),
        });
      }
      return { workflows };
    }

    return {
      async request({ definitionKey, stepId, subjectPartyId, governed }) {
        const kind = byKey.get(definitionKey);
        const step = stepOf(definitionKey, stepId);
        if (!kind || !step) throw new Error('A module asked for a workflow step it does not ship.');
        if (!(await keysOn()).includes(definitionKey)) throw refusal('not_found');

        const version = (await latestVersion(definitionKey)) ?? (await storeShipped(kind));
        const stored = workflowDefinitionSchema.parse(version.document);
        if (tenantVersionProblems(kind.definition, stored).length > 0) {
          throw new Error('The stored version of a workflow breaks the rules for tenant versions.');
        }

        const authority = governed === undefined ? null : await authorityFor(governed);

        let created;
        try {
          created = await db
            .insertInto('app.approval_request')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              definition_version_id: version.id,
              step_id: step.id,
              requested_by: membership.id,
              ...(authority === null ? {} : { authority: JSON.stringify(authority) }),
            }))
            .returning(['id', 'required_approvals'])
            .executeTakeFirstOrThrow();
        } catch (error) {
          throw databaseRefusal(error) ?? error;
        }
        await audit.record({
          action: 'platform.approval.requested',
          entityId: created.id,
          changes: {
            'app.approval_request.definition_version_id': { after: version.id },
            'app.approval_request.step_id': { after: step.id },
            'app.approval_request.required_approvals': { after: created.required_approvals },
            ...(authority === null
              ? {}
              : { 'app.approval_request.authority': { after: authority } }),
          },
          ...(subjectPartyId === undefined ? {} : { subjectPartyId }),
        });
        return created.id;
      },

      async decide(id, decision, options) {
        const loaded = await loadOrThrow(id, true);
        if (options?.inbox === true && loaded.kind.decidedInTool === true) {
          throw refusal('decide_in_tool');
        }
        const { row, decisions } = loaded;
        const checked = await mayDecide(loaded);
        if (!checked.allowed) throw refusal(refusedAs(checked.reason, row.status));
        const signedInAt = session.recentAuthAt?.getTime();
        const now = Date.now();
        if (signedInAt === undefined || now - signedInAt > STEP_UP_WINDOW_MS || signedInAt > now) {
          throw refusal('step_up');
        }

        let decidedAt: Date;
        try {
          ({ decided_at: decidedAt } = await db
            .insertInto('app.approval_decision')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              request_id: id,
              decided_by: membership.id,
              outcome: decision.outcome,
              reason_code: decision.outcome === 'reject' ? decision.reasonCode : null,
            }))
            .returning('decided_at')
            .executeTakeFirstOrThrow());
        } catch (error) {
          throw databaseRefusal(error) ?? error;
        }

        const settled = stepOutcome(requestState(row), [
          ...decisionStates(decisions),
          { decidedBy: membership.id, outcome: decision.outcome },
        ]);
        if (settled !== 'pending') await close(id, settled);
        await audit.record({
          action:
            decision.outcome === 'approve'
              ? 'platform.approval.approved'
              : 'platform.approval.rejected',
          entityId: id,
          changes: {
            'app.approval_decision.outcome': { after: decision.outcome },
            ...(decision.outcome === 'reject'
              ? { 'app.approval_decision.reason_code': { after: decision.reasonCode } }
              : {}),
            ...(settled === 'pending'
              ? {}
              : { 'app.approval_request.status': { before: 'pending', after: settled } }),
          },
          ...(await partyOf(loaded)),
        });
        if (settled !== 'pending') {
          await publishDecided(
            tx,
            { requestId: id, outcome: settled, decidedAt: decidedAt.toISOString() },
            { requestId, membershipId: membership.id },
          );
        }
        return detail(await loadOrThrow(id));
      },

      async withdraw(id, reasonCode) {
        const loaded = await loadOrThrow(id, true);
        if (loaded.row.requested_by !== membership.id) throw refusal('not_requester');
        if (loaded.row.status !== 'pending') throw refusal('request_closed');
        await close(id, 'withdrawn', reasonCode);
        await audit.record({
          action: 'platform.approval.withdrawn',
          entityId: id,
          changes: {
            'app.approval_request.status': { before: 'pending', after: 'withdrawn' },
            'app.approval_request.close_reason': { after: reasonCode },
          },
          ...(await partyOf(loaded)),
        });
        return detail(await loadOrThrow(id));
      },

      authority: answerFor,

      async holds(membershipId, authority) {
        return holdsAuthority(authority, await holdingsOf(membershipId));
      },

      async holdersAmong(requestId, membershipIds) {
        const { row } = await loadOrThrow(requestId);
        const authority = authorityOf(row);
        const found: string[] = [];
        for (const id of membershipIds) {
          if (holdsAuthority(authority, await holdingsOf(id))) found.push(id);
        }
        return found;
      },

      async describeAuthority(authority) {
        const names = await authorityNames(authority);
        if (names === null) throw new Error('An authority always has names.');
        return names;
      },

      settings,

      async setApprovers({ key, stepId, approvers }) {
        const kind = byKey.get(key);
        if (!kind || !stepOf(key, stepId) || !(await keysOn()).includes(key)) {
          throw refusal('not_found');
        }
        const shipped = workflowDefinitionSchema.parse(kind.definition);
        const version = (await latestVersion(key)) ?? (await storeShipped(kind));
        const stored = workflowDefinitionSchema.parse(version.document);
        const before = stored.approvalSteps.find(({ id }) => id === stepId)?.approvers;
        if (before === approvers) return settings();

        const next = workflowDefinitionSchema.parse({
          ...stored,
          version: stored.version + 1,
          approvalSteps: stored.approvalSteps.map((step) =>
            step.id === stepId ? { ...step, approvers } : step,
          ),
        });
        if (tenantVersionProblems(shipped, next).length > 0) throw refusal('too_few_approvers');
        try {
          await db
            .insertInto('app.workflow_definition_version')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              definition_id: version.definition_id,
              version: next.version,
              document: JSON.stringify(next),
              created_by: membership.id,
            }))
            .execute();
        } catch (error) {
          throw databaseRefusal(error) ?? error;
        }
        await insertConfigVersion(
          tx,
          membership.id,
          workflowConfigEntityType,
          version.definition_id,
          [
            { field: 'version', from: stored.version, to: next.version },
            { field: `${stepId}.approvers`, from: before, to: approvers },
          ],
        );
        await audit.record({
          action: 'platform.approvers_needed.changed',
          entityId: version.definition_id,
          changes: {
            'app.workflow_definition.key': { after: key },
            'app.approval_request.step_id': { after: stepId },
            'app.approval_request.required_approvals': { before, after: approvers },
          },
        });
        return settings();
      },

      state: async (id) => detail(await loadOrThrow(id)),

      async read(id) {
        const loaded = await loadOrThrow(id);
        if (loaded.kind.definition.sensitiveRead) {
          await audit.read({
            action: 'platform.approval.viewed',
            entityId: id,
            ...(await partyOf(loaded)),
          });
        }
        return detail(loaded);
      },

      async standing(requestIds) {
        const found = new Map<string, 'may_decide' | Refusal>();
        const keys = await keysOn();
        if (requestIds.length === 0 || keys.length === 0) return found;
        const rows = await db
          .selectFrom('app.approval_request')
          .select(REQUEST_COLUMNS)
          .where('id', 'in', [...new Set(requestIds)])
          .where('status', '=', 'pending')
          .where('definition_key', 'in', keys)
          .execute();
        const reached = await reachedBy(rows);
        const decisions = await decisionsOf(rows.map(({ id }) => id));
        for (const row of rows) {
          const subjectId = reached.get(row.id);
          const step = stepOf(row.definition_key, row.step_id);
          const kind = byKey.get(row.definition_key);
          if (subjectId === undefined || step === undefined || kind === undefined) continue;
          const own = decisions.filter(({ request_id }) => request_id === row.id);
          const answer = await mayDecide({ kind, step, row, subjectId, decisions: own });
          found.set(row.id, answer.allowed ? 'may_decide' : answer.reason);
        }
        return found;
      },

      async list(view, cursor) {
        const keys = await keysOn();
        if (keys.length === 0) return { requests: [], nextCursor: null };
        let scanned = cursor === undefined ? undefined : readCursor(cursor);
        const found: [RequestRow, string, DecisionRow[]][] = [];
        const page = async (nextCursor: string | null) => {
          const names = await memberNames(
            tx,
            found.map(([row]) => row.requested_by),
          );
          const requests: ApprovalRequest[] = found.map(([row, subjectId, own]) =>
            summary(row, subjectId, own, names),
          );
          return { requests, nextCursor };
        };
        for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
          let query = db
            .selectFrom('app.approval_request')
            .select(REQUEST_COLUMNS)
            .select((eb) => eb.cast<string>('requested_at', 'text').as('cursor_at'))
            .where('status', '=', 'pending')
            .where('definition_key', 'in', keys)
            .where('requested_by', view === 'mine' ? '=' : '<>', membership.id)
            .orderBy('requested_at')
            .orderBy('id')
            .limit(BATCH_SIZE);
          if (scanned !== undefined) {
            const [at, id] = scanned;
            query = query.where((eb) => {
              const from = eb.cast<Date>(eb.val(at), 'timestamptz');
              return eb.or([
                eb('requested_at', '>', from),
                eb.and([eb('requested_at', '=', from), eb('id', '>', id)]),
              ]);
            });
          }
          const rows = await query.execute();
          const reached = await reachedBy(rows);
          const decisions = await decisionsOf(rows.map(({ id }) => id));
          for (const { cursor_at, ...row } of rows) {
            scanned = [cursor_at, row.id];
            const subjectId = reached.get(row.id);
            const step = stepOf(row.definition_key, row.step_id);
            const kind = byKey.get(row.definition_key);
            const own = decisions.filter(({ request_id }) => request_id === row.id);
            const shown =
              subjectId !== undefined &&
              step !== undefined &&
              kind !== undefined &&
              (view === 'mine' ||
                (await mayDecide({ kind, step, row, subjectId, decisions: own })).allowed);
            if (shown) found.push([row, subjectId, own]);
            if (found.length === PAGE_SIZE) return page(writeCursor(scanned));
          }
          if (rows.length < BATCH_SIZE) return page(null);
        }
        return page(scanned === undefined ? null : writeCursor(scanned));
      },
    };
  };
}
