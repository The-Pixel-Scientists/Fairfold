# Approvals

## What it is for

Use an approval when one person must sign off before another person may do
something. Examples are releasing a payment run or exporting a restricted
list.

The platform keeps the request, the decisions and the rules about who may
decide. Your module keeps the record the approval is about. The design is in
[ADR 0038](../adr/0038-workflow-and-approvals.md) (proposed).

## Today

- The service (`context.workflow`) and the inbox routes are wired.
- `approvalKinds` in `apps/api/src/platform/approvals/kinds.ts` is empty. No
  module ships a workflow yet, so the inbox is empty.
- Nothing in the running code stores a tenant's first version of a definition
  in `app.workflow_definition_version`. `request()` throws until that row
  exists. Ask the lead how it is seeded before you ship a workflow.
- The grants stage flow is a workflow with no approval step. It shows the
  definition format. It does not call the service.

## How a module uses it

### 1. Define the workflow

A definition lists states, the transitions between them, and the approval
steps a transition needs. Build it with `defineWorkflow()` from
`@pixel-scientists/domain/workflow`. It throws if the definition breaks a
rule. This is the shape, from `modules/grants/src/server/submissions/stage-workflow.ts`:

```ts
return defineWorkflow({
  key: 'grants.stage_flow',
  version: 1,
  sensitiveRead: false,
  states: stages.map(({ id, name }) => ({ id, label: name })),
  initial: first.id,
  transitions: [/* from, to, label, permission, optional approval step id */],
  approvalSteps: [],
});
```

An approval step has these fields:

| Field                             | Meaning                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `id`, `label`                     | A stable snake_case id, and the words people see                               |
| `approveLabel`, `rejectLabel`     | The button text, such as "Approve payment"                                     |
| `permission`                      | A console permission of your module that each approver also holds              |
| `approvers`                       | How many different people must approve, 1 to 5                                 |
| `minApprovers`                    | Optional. The fewest an organisation may set; left out, it is `approvers`      |
| `movesMoney`                      | Marks a step where money moves                                                 |
| `remindAfterDays`, `dueAfterDays` | Optional. They remind, or flag a request as overdue. The request stays pending |

The rules `defineWorkflow()` enforces include:

- The key is `<module>.<name>`, and the module is a known module.
- Every transition and step permission belongs to your module and is a
  console permission.
- Each approval step gates exactly one transition.
- Every state is reachable from the initial state.

### 2. Ship it and register how to reach its subjects

Give the platform an `ApprovalKind`: your definition, and a `reach()`
function that turns request ids into subject ids through your link table.
Add it to `approvalKinds`. That is a change in `apps/api`, so ask the lead.

```ts
export interface ApprovalSubjects {
  reach(tx, reader, requestIds): Promise<ReadonlyMap<string, string>>;
  partyId?(tx, subjectId): Promise<string | null>;
}
```

`reach()` must apply your record's scope rule (see
[Record-level scopes](record-level-scopes.md)). A request the reader cannot
reach reads as missing, with a 404.

### 3. Own the link table

An approval request names no subject. Your module links the two with its own
table, one per kind of subject. The pattern is written in the header of
`packages/db/migrations/0094_app_approval_request/up.sql`:

- Columns: `tenant_id`, your subject id, `approval_request_id`,
  `definition_key` and `step_id`.
- A composite foreign key to your subject, and one to
  `app.approval_request (tenant_id, id, definition_key, step_id)`. Both are
  `ON DELETE RESTRICT`.
- A unique key on the request.
- A `BEFORE INSERT` trigger that runs `app.check_approval_link()`. It refuses
  a request that is not pending or already has a decision.

Do not add an `owner_type` and `owner_id` pair that points at any table. That
breaks rule 3.

### 4. Ask, decide and read in your handler

Everything runs in the request's own tenant transaction, so your change and
the request commit or roll back together. This is the interface, from
`apps/api/src/platform/approvals/service.ts`:

```ts
request(input: { definitionKey: string; stepId: string; subjectPartyId?: string }): Promise<string>;
decide(requestId: string, decision: Decision): Promise<ApprovalRequestDetail>;
withdraw(requestId: string, reasonCode: WithdrawalReason): Promise<ApprovalRequestDetail>;
state(requestId: string): Promise<ApprovalRequestDetail>;
read(requestId: string): Promise<ApprovalRequestDetail>;
list(view: 'to_decide' | 'mine', cursor?: string): Promise<ApprovalPage>;
```

- Your handler calls `context.workflow.request()`. It returns the request id.
  Insert your link row with that id in the same transaction.
- Approvers decide through the inbox routes, `approveRequest` and
  `rejectRequest`, from `@pixel-scientists/domain/workflow`. Your module does
  not write decisions.
- When the decision settles the step, the service closes the request. Your
  module still makes its own named transition afterwards, through
  `checkApprovalForAction()`. The engine only answers. A person's action
  makes the change.

### 5. Show the shared panel

Use `ApprovalPanel` and `ApprovalDecisionDialog` from
`packages/ui/src/approval/`. Pass the subject's summary as the panel's
children. Do not build a second approval screen.

## What it protects

| Rule    | How                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rule 3  | The link table uses composite foreign keys. The request holds no subject column                                                                                                      |
| Rule 4  | The service writes `platform.approval.requested`, `.approved`, `.rejected`, `.withdrawn` and, where `sensitiveRead` is true, `.viewed`. Values are ids and codes                     |
| Rule 6  | The actor is the session's membership. A trigger refuses any other                                                                                                                   |
| Rule 9  | Nothing closes a request on a timer. A rejection closes its request in the same transaction. Reminder and due days only remind and flag                                              |
| Rule 10 | A tenant stores numbered versions of a definition. A version may only change approver counts, never below the step's floor, and reminder days. `tenantVersionProblems()` checks this |

Separation of duties is enforced twice, in `checkApprovalDecision()` and by
triggers in migration 0095:

- The member who made a request never decides it.
- Each approver counts once. A step needs N different approvers.
- Every decision needs the member to have signed in again in the last
  5 minutes, whether or not the step moves money.
- A decision on a closed request, or one that already has its approvals, is
  refused.

### Delegated authority

Where an organisation's scheme of delegation governs what you ask about,
pass `governed` with the request: the action (`award`, `payment`,
`payment_details` or `variation`), the amount in minor units, and its
currency (left out, the base currency):

```ts
await context.workflow.request({
  definitionKey: PAYMENT_RUN_WORKFLOW,
  stepId: PAYMENT_RUN_STEP,
  governed: { action: 'payment', amountMinor: total, currency: run.currency },
});
```

With Governance on and rules for the action, the platform keeps on the
request who may decide and how many must approve (migration 0385,
[ADR 0053](../adr/0053-delegated-authority-rules.md)). The narrowest rule
that covers the amount sets the count, which can be up to 9; only members
who hold a covering role or are in a covering team may decide, and the
database refuses anyone else. With rules for the action and none in force
covering the amount, `request` refuses with a 409, and the route's
transaction rolls back with it. With no rule for the action,
or Governance off, the step's own count applies as before.

A page that offers the decision asks `context.workflow.standing(requestIds)`,
which answers `may_decide` or why not, by the same checks as `decide`. Don't
work it out from permissions: they know nothing of the authority.

When the request closes as approved or rejected, the service publishes
`platform.approval_decided.v1` in the same transaction. Your module can
subscribe. See [Events and the outbox](events-and-outbox.md).

What breaks if you go around it:

- If you store your own "approved by" column, the requester can approve
  their own request, and nothing proves who decided.
- If a job or handler moves your record on after a timeout, you break rule 9.
  A test in `apps/api/src/platform/approvals/rule9.test.ts` checks that no
  worker or timer calls the service.
- If you copy a subject's details into the request, you add personal data the
  erasure code does not know about.

## Before you merge

- [ ] The definition is built with `defineWorkflow()`, with version 1.
- [ ] Each approval step gates one transition, with a permission of your
      module.
- [ ] Your link table has composite foreign keys, a unique key on the request
      and the `check_approval_link()` trigger.
- [ ] The link table is classified, has RLS and has a cross-tenant denial
      test.
- [ ] `reach()` uses your scope rule. A test shows another member in the same
      tenant gets a 404.
- [ ] Your handler inserts the link in the same transaction as `request()`.
- [ ] Nothing moves your record after an approval except a named person's
      action.
- [ ] Your screen uses `ApprovalPanel`.
