// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records of the first funder's that the demo's data does not hold, such as
// an email logged to CRM or a sign-on provider, so the tenant walk has one of
// each to ask for. They are only ever read by id, so they need no more than
// the database asks of them.

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { SubjectAccessExport } from '@pixel-scientists/domain/platform/subject-access';
import { BID_STEP, BID_WORKFLOW, bidWorkflow } from '@pixel-scientists/finder/contracts';

import {
  addList,
  matchRow,
  officerRow,
  snapshotRow,
} from '../../../../packages/db/test/assure/fixtures.ts';
import { withClient } from '../../../../packages/db/test/connect.ts';
import {
  accessRow,
  boardRow,
  policyRow,
  proposalRow,
  seatRow,
  versionRow,
} from '../../../../packages/db/test/governance/fixtures.ts';
import { importJobRow, referenceRow } from '../../../../packages/db/test/crm/fixtures.ts';
import {
  addBidParts,
  answerRow,
  choiceRow as finderChoiceRow,
  questionRow as bidQuestionRow,
  reportRow as bidReportRow,
} from '../../../../packages/db/test/finder/fixtures.ts';
import {
  donorViewRow,
  entryRow,
  fundChargeRow,
  ruleRow,
} from '../../../../packages/db/test/funds/fixtures.ts';
import { runRow } from '../../../../packages/db/test/insight/fixtures.ts';
import { requestRow } from '../../../../packages/db/test/job-request/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  documentRow,
  monitoringRow,
  namedRefereeRow,
  offerRow,
  wantedDocumentRow,
} from '../../../../packages/db/test/people/fixtures.ts';
import {
  addShareParts,
  bankRow,
  extraDetailRow,
  profilePersonRow,
  yearRow,
} from '../../../../packages/db/test/passport/fixtures.ts';
import {
  asMigratorIn,
  committedIn,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { teamMemberRow, teamRow } from '../../../../packages/db/test/teams/fixtures.ts';
import {
  bookingRow,
  claimItemRow,
  claimRow,
  hoursRow,
  involvementRow,
  receiptRow,
  volunteerRow,
} from '../../../../packages/db/test/volunteers/fixtures.ts';
import type { Order } from './order.ts';

type Client = Parameters<typeof insertRow>[0];

/** What the walk's storage holds under every key but those in `kept`: a file any upload route takes. */
export const STORED = Buffer.from(
  '%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** The files the walk reads as well as sends, by storage key. */
export const kept = new Map<string, Buffer<ArrayBuffer>>();

/** A grant in the open grants data to an organisation, which only the loader's roles can read here. */
export const openGrant = { id: '' };

/**
 * Lets a portal account into its funder's trustees' pages, with a seat on a
 * group of its own. Without one, those pages refuse the account before they
 * look for the record it asked for.
 */
export async function seatTrustee(
  client: Client,
  tenant: TestTenant,
  account: { readonly userId: string; readonly membershipId: string },
): Promise<void> {
  const member = account.membershipId;
  const person = await addPerson(client, tenant, { user_id: account.userId });
  const board = await insertRow(client, 'governance.board', boardRow(tenant, member));
  await insertRow(client, 'governance.board_member', seatRow(tenant, { member, board }, person));
  await insertRow(client, 'governance.proposal', proposalRow(tenant, { member, board }));
  const access = await insertRow(
    client,
    'governance.trustee_access',
    accessRow(tenant, member, person),
  );
  await client.query(
    "UPDATE governance.trustee_access SET status = 'active', membership_id = $2 WHERE id = $1",
    [access, member],
  );
}

/**
 * Says which funder in the open grants data a funder is, so a request can name
 * one. That data is the same for everybody, so both funders say the same one.
 */
export const nameOpenFunder = (tenant: TestTenant): Promise<unknown> =>
  asMigratorIn(tenant.id, async (client) => {
    // Only the role that loads the data can read it here.
    await client.query('SET LOCAL ROLE owner_atlas_add_open_grants');
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM atlas.open_funder ORDER BY name LIMIT 1',
    );
    await client.query('SET LOCAL ROLE owner_atlas_finish_open_load');
    const { rows: grants } = await client.query<{ id: string }>(
      `SELECT g.id FROM atlas.open_grant g JOIN atlas.source s ON s.current_load_id = g.load_id
        WHERE g.counted AND g.recipient_name IS NOT NULL ORDER BY g.grant_ref LIMIT 1`,
    );
    openGrant.id = grants[0]?.id ?? '';
    await client.query('RESET ROLE');
    await client.query(
      `INSERT INTO atlas.setting (tenant_id, own_funder_id, created_by, updated_by)
       SELECT tenant_id, $1, id, id FROM app.membership LIMIT 1
       ON CONFLICT (tenant_id) DO UPDATE SET own_funder_id = excluded.own_funder_id`,
      [rows[0]?.id],
    );
  });

export async function addMissing(tenant: TestTenant, order: Order): Promise<void> {
  await withClient('migrator', (client) =>
    committedIn(client, tenant.id, (inTenant) => add(inTenant, tenant, order)),
  );
}

async function add(client: Client, tenant: TestTenant, order: Order): Promise<void> {
  /** The first row of a query in the order `tables` were written, each with any alias after it. */
  const one = async (sql: string, ...tables: string[]): Promise<Record<string, string>> => {
    const { rows } = await client.query<Record<string, string>>(
      `${sql} ORDER BY ${tables.map((named) => order(...(named.split(' ') as [string, string?]))).join(', ')} LIMIT 1`,
    );
    const [row] = rows;
    if (row === undefined) throw new Error(`The demo's data has nothing for: ${sql}`);
    return row;
  };
  const make = (table: string, row: Row): Promise<string> =>
    insertRow(client, table, { tenant_id: tenant.id, ...row });

  const { id: member = '' } = await one(
    "SELECT id FROM app.membership WHERE roles @> ARRAY['programme_manager']",
    'app.membership',
  );
  const { id: organisation = '' } = await one(
    'SELECT id FROM party.organisation',
    'party.organisation',
  );
  const application = await one(
    `SELECT a.id, a.round_id, a.organisation_id, a.form_version_id FROM grants.application a
       JOIN party.person p ON p.id = a.applicant_person_id
       JOIN app.membership m ON m.user_id = p.user_id
      WHERE a.status = 'submitted' AND a.organisation_id IS NOT NULL`,
    'grants.application a',
    'party.person p',
    'app.membership m',
  );
  // The walk withdraws one proposal and decides another before it asks for the rest.
  const { board = '' } = await one(
    "SELECT board_id AS board FROM governance.proposal WHERE status = 'open'",
    'governance.proposal',
  );
  for (const title of ['Second proposal', 'Third proposal']) {
    await insertRow(
      client,
      'governance.proposal',
      proposalRow(tenant, { member, board }, { title }),
    );
  }
  /** A clean file whose bytes are STORED, which the walk's storage answers for a key it does not keep. */
  const file = async (change: Row = {}, bytes = STORED): Promise<string> => {
    const id = await make('app.file', {
      name: 'Accounts 2025.pdf',
      content_type: 'application/pdf',
      size_bytes: bytes.length,
      created_by: member,
      ...change,
    });
    const key = `clean/${tenant.id}/${id}`;
    if (bytes !== STORED) kept.set(key, bytes);
    await client.query(
      `UPDATE app.file SET scan_state = 'clean', scanned_at = now(), sha256 = $2,
              storage_key = $3 WHERE id = $1`,
      [id, createHash('sha256').update(bytes).digest(), key],
    );
    return id;
  };
  /** A file a job made. */
  const output = (bytes?: Buffer<ArrayBuffer>) =>
    file({ name: 'export.json', content_type: 'application/json', job_output: true }, bytes);
  const by = { created_by: member };
  /** Stores a workflow with one step, or the one shipped. */
  const store = async (
    key: string,
    step: string,
    permission: string,
    shipped?: object,
  ): Promise<string> => {
    const definition = await make('app.workflow_definition', { key, ...by });
    return make('app.workflow_definition_version', {
      definition_id: definition,
      version: 1,
      document: shipped ?? {
        key,
        version: 1,
        sensitiveRead: false,
        states: [
          { id: 'waiting', label: 'Waiting for approval' },
          { id: 'approved', label: 'Approved', terminal: true },
        ],
        initial: 'waiting',
        transitions: [
          { from: 'waiting', to: 'approved', label: 'Approve', permission, approval: step },
        ],
        approvalSteps: [
          {
            id: step,
            label: 'Approve the change',
            approveLabel: 'Approve',
            rejectLabel: 'Turn down',
            permission,
            approvers: 1,
            movesMoney: false,
          },
        ],
      },
      ...by,
    });
  };
  /** A request for a sign-off, as the two kinds of change to a grant wait for. */
  const approval = async (
    key: string,
    step: string,
    permission: string,
    shipped?: object,
  ): Promise<string> => {
    // The demo keeps the workflows its own approvals went through.
    const { rows: kept } = await client.query<{ id: string }>(
      `SELECT v.id FROM app.workflow_definition_version v
         JOIN app.workflow_definition d ON d.tenant_id = v.tenant_id AND d.id = v.definition_id
        WHERE d.key = $1 ORDER BY v.version DESC LIMIT 1`,
      [key],
    );
    const version = kept[0]?.id ?? (await store(key, step, permission, shipped));
    return make('app.approval_request', {
      definition_version_id: version,
      definition_key: key,
      step_id: step,
      required_approvals: 1,
      requested_by: member,
    });
  };
  const onApplication = { application_id: application['id'], ...by };

  // Organisation Profile. In the demo a charity keeps one, and the funder only asks for it.
  const profile = await addShareParts(client, tenant);
  await insertRow(
    client,
    'passport.profile_person',
    profilePersonRow(tenant, member, profile.person),
  );
  await insertRow(client, 'passport.extra_detail', extraDetailRow(tenant, member));
  await insertRow(client, 'passport.profile_year', yearRow(tenant, member));
  await insertRow(client, 'passport.bank_evidence', bankRow(tenant, member));

  // Bid Manager. In the demo a charity writes bids, and the funder does not.
  const bidding = await addBidParts(client, tenant);
  const author = { created_by: bidding.member, updated_by: bidding.member };
  await client.query('UPDATE finder.funder SET organisation_id = $2 WHERE id = $1', [
    bidding.funder,
    await addOrganisation(client, tenant),
  ]);
  await make('finder.funder_contact', {
    funder_id: bidding.funder,
    person_id: await addPerson(client, tenant),
    role: 'Grants officer',
    ...author,
  });
  for (const list of ['answer_topic', 'budget_heading', 'result_reason']) {
    await insertRow(client, 'finder.choice', finderChoiceRow(tenant, bidding.member, list));
  }
  await make('finder.fit_question', { question: 'Synthetic question', ...author });
  const answer = await insertRow(client, 'finder.answer', answerRow(tenant, bidding.member));
  await make('finder.answer_version', {
    answer_id: answer,
    number: 1,
    body: 'Synthetic words',
    created_by: bidding.member,
  });
  await insertRow(client, 'finder.bid_question', bidQuestionRow(tenant, bidding));
  await insertRow(client, 'finder.bid_report', bidReportRow(tenant, bidding));

  // Grants.
  // A file is added to a draft and a sign-off asked for by the member signed
  // in. What matters here is only that each row is there to ask for.
  const checked = [
    'app.file',
    'app.job_request',
    'grants.application_file',
    'grants.round',
    'grants.historic_file',
    'grants.monitoring_response',
    'app.workflow_definition',
    'app.workflow_definition_version',
    'app.approval_request',
    'forms.response',
    'governance.policy_version',
  ];
  for (const table of checked) await client.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
  // The files a profile and a copy of one name are ones the walk's storage can send.
  await client.query(
    `UPDATE app.file SET sha256 = $1, size_bytes = $2
      WHERE id IN (SELECT file_id FROM passport.document_version
                   UNION SELECT file_id FROM passport.received_document)`,
    [createHash('sha256').update(STORED).digest(), STORED.length],
  );
  // No form in the demo's data asks for a file, and a published form never
  // changes, so row-level security is lifted for this one update.
  await client.query('ALTER TABLE grants.form_version NO FORCE ROW LEVEL SECURITY');
  await client.query(
    `UPDATE grants.form_version
        SET definition = jsonb_insert(definition, '{sections,0,fields,0}', $1)
      WHERE tenant_id = $2 AND (id = $3 OR id IN (
        SELECT form_version_id FROM grants.application WHERE tenant_id = $2 AND status = 'draft'))`,
    [
      JSON.stringify({
        id: 'f_accounts',
        type: 'file',
        label: 'Your accounts',
        required: false,
        audiences: ['applicant', 'staff'],
        allowedTypes: ['application/pdf'],
        maxBytes: 1024 * 1024,
        maxFiles: 5,
        identity: false,
        conditions: [],
      }),
      tenant.id,
      application['form_version_id'],
    ],
  );
  await client.query('ALTER TABLE grants.form_version FORCE ROW LEVEL SECURITY');
  await make('grants.application_file', {
    ...onApplication,
    file_id: await file(),
    field_id: 'f_accounts',
  });
  await make('grants.repayment', {
    ...onApplication,
    amount_minor: 25_000,
    received_on: '2026-03-31',
  });
  await make('grants.adjustment', {
    round_id: application['round_id'],
    organisation_id: application['organisation_id'],
    kind: 'alternative_route',
    reason_code: 'access_needs',
    granted_by: member,
  });
  // References: one waiting on a submission, and someone an applicant named.
  const askedReferee = await make('grants.reference', {
    application_id: (
      await one(
        "SELECT id FROM grants.application WHERE status = 'submitted'",
        'grants.application',
      )
    )['id'],
    name: 'Synthetic Referee',
    email: 'referee@example.org',
    token_hash: randomBytes(32),
    created_by: member,
    updated_by: member,
  });
  await insertRow(client, 'grants.reference_answer', {
    tenant_id: tenant.id,
    reference_id: askedReferee,
    position: 0,
    question: 'How do you know them?',
  });
  await make('grants.named_referee', {
    application_id: application['id'],
    created_by: member,
    name: 'Synthetic Referee',
    email: 'referee@example.org',
    capacity: 'A partner',
    ask_first: false,
  });
  const colleague = await one(
    'SELECT id, application_id FROM grants.application_colleague',
    'grants.application_colleague',
  );
  await make('grants.application_handover', {
    application_id: colleague['application_id'],
    colleague_id: colleague['id'],
    requested_by: (
      await one("SELECT id FROM app.membership WHERE roles @> ARRAY['applicant']", 'app.membership')
    )['id'],
  });
  const message = await one(
    `SELECT m.id, t.application_id FROM grants.application_message t
       JOIN app.message m ON m.thread_id = t.thread_id`,
    'grants.application_message t',
    'app.message m',
  );
  await make('grants.application_revision', {
    application_id: message['application_id'],
    message_id: message['id'],
    answers_version_before: 1,
    requested_by: member,
  });
  await make('grants.round_invitation', {
    round_id: application['round_id'],
    organisation_id: organisation,
    invited_by: member,
  });
  await make('grants.document_link', {
    application_id: application['id'],
    url: 'https://files.example.org/plan',
    host: 'files.example.org',
    label: 'Plan',
    ...by,
  });
  await make('grants.history_import', {
    title: 'Earlier grants',
    kind: 'applications',
    programme_id: (await one('SELECT id FROM grants.programme', 'grants.programme'))['id'],
    mapping: JSON.stringify({
      kind: 'applications',
      columns: {
        reference: 'Reference',
        round: 'Round',
        organisation: 'Charity number',
        organisationName: 'Name',
        contactEmail: null,
        submittedOn: 'Date',
        outcome: 'Outcome',
        awarded: null,
        decidedOn: null,
        answers: [],
      },
      roundId: null,
      outcomes: [],
      dates: 'day_first',
    }),
    row_count: 0,
    ...by,
    updated_by: member,
  });
  await make('grants.saved_view', {
    name: 'Waiting on us',
    filter: '{}',
    sort: '{}',
    columns: ['reference'],
    ...by,
    updated_by: member,
  });
  const stages = await one(
    `SELECT a.id AS application_id, a.round_id, f.id AS from_stage_id, t.id AS to_stage_id
       FROM grants.application a
       JOIN grants.stage f ON f.id = a.stage_id
       JOIN grants.stage t ON t.round_id = a.round_id AND t.id <> f.id
      WHERE a.status = 'submitted'`,
    'grants.application a',
    'grants.stage f',
    'grants.stage t',
  );
  await make('grants.stage_move', {
    ...stages,
    path_id: 'path_1',
    approval_request_id: await approval(
      'grants.stage_move',
      'approve_move',
      'grants.stage_moves.approve',
    ),
    ...by,
  });
  await make('grants.variation', {
    ...onApplication,
    reason: 'The project grew.',
    award_before_minor: 1_000_000,
    award_after_minor: 1_200_000,
    payments: '[]',
    approval_request_id: await approval(
      'grants.variation',
      'approve_variation',
      'grants.variations.approve',
    ),
  });

  await make('finder.bid_file', {
    bid_id: bidding.bid,
    file_id: await file(),
    what: 'Accounts',
    ...author,
  });
  await make('finder.bid_approval', {
    bid_id: bidding.bid,
    approval_request_id: await approval(
      BID_WORKFLOW,
      BID_STEP,
      'finder.bids.sign_off',
      bidWorkflow,
    ),
    put_forward: JSON.stringify({
      funderId: bidding.funder,
      fundId: null,
      currency: 'GBP',
      askedMinor: 500_000,
      questions: [],
      budget: [],
    }),
  });

  const assisted = await one(
    `SELECT a.round_id, a.form_version_id, a.applicant_person_id, o.id AS organisation_id
       FROM grants.application a, party.organisation o
      WHERE NOT EXISTS (SELECT FROM grants.application t WHERE t.organisation_id = o.id)`,
    'grants.application a',
    'party.organisation o',
  );
  await make('grants.application', { ...assisted, submission_route: 'assisted' });
  const { application_id: applied = '', ...monitored } = await one(
    `SELECT a.id AS application_id, a.round_id, a.form_version_id
       FROM grants.application a JOIN party.person p ON p.id = a.applicant_person_id
       JOIN app.membership m ON m.user_id = p.user_id
       JOIN grants.round r ON r.id = a.round_id
      WHERE a.status = 'submitted' AND r.closes_at < now()`,
    'grants.application a',
    'party.person p',
    'app.membership m',
    'grants.round r',
  );
  await client.query('UPDATE grants.round SET monitoring_form_version_id = $2 WHERE id = $1', [
    monitored['round_id'],
    monitored['form_version_id'],
  ]);
  await make('grants.monitoring_response', {
    application_id: applied,
    ...monitored,
    answers: '{}',
    privacy_notice_version: '1.0',
  });
  await client.query(
    `UPDATE grants.historic_file SET file_id = $1, state = 'stored', stored_by = $2, stored_at = now()
      WHERE id = (SELECT id FROM grants.historic_file ORDER BY ${order('grants.historic_file')} LIMIT 1)`,
    [await file(), member],
  );
  /** A file on its way in parts, none of which has arrived. */
  const upload = async (target: string, began: string): Promise<void> => {
    const id = await make('app.file', {
      name: 'Building plans.pdf',
      content_type: 'application/pdf',
      size_bytes: 12_000_000,
      created_by: began,
    });
    await make('app.file_upload', {
      id,
      created_by: began,
      target,
      storage_upload_id: 'walk-upload',
      part_bytes: 8_388_608,
      parts: 2,
    });
    for (const part of [1, 2]) await make('app.file_upload_part', { file_id: id, part });
  };
  const draft = await one(
    `SELECT a.id, m.id AS member FROM grants.application a
       JOIN party.person p ON p.id = a.applicant_person_id
       JOIN app.membership m ON m.user_id = p.user_id
      WHERE a.status = 'draft' AND a.submission_route = 'portal'`,
    'grants.application a',
    'party.person p',
    'app.membership m',
  );
  await upload(`grants.application:${draft['id'] ?? ''}:f_accounts`, draft['member'] ?? '');
  const { id: waiting = '' } = await one(
    'SELECT id FROM grants.historic_file WHERE file_id IS NULL',
    'grants.historic_file',
  );
  await upload(`grants.historic_file:${waiting}`, member);

  // Forms.
  await make('forms.response', {
    ...(await one(
      `SELECT f.form_id, f.id AS form_version_id, p.id AS respondent_person_id,
              m.id AS created_by
         FROM forms.form_version f
         JOIN party.person p ON p.user_id IS NOT NULL
         JOIN app.membership m ON m.user_id = p.user_id
        WHERE f.status = 'published' AND m.roles = ARRAY['applicant']`,
      'forms.form_version f',
      'party.person p',
      'app.membership m',
    )),
    route: 'signed_in',
    status: 'submitted',
    submitted_at: '2026-12-15T09:00:00Z',
    retain_until: '2032-12-15T09:00:00Z',
  });

  // Volunteers. Nobody in the demo's data both volunteers and signs in.
  const { id: person = '' } = await one(
    `SELECT p.id FROM party.person p JOIN app.membership m ON m.user_id = p.user_id
      WHERE m.roles = ARRAY['applicant']
        AND NOT EXISTS (SELECT FROM volunteers.volunteer v WHERE v.person_id = p.id)`,
    'party.person p',
    'app.membership m',
  );
  const settled = await one(
    `SELECT s.id AS shift, s.role_id AS role, t.id AS stage, k.id AS kind, q.id AS requirement
       FROM volunteers.shift s, volunteers.stage t, volunteers.list_item k, volunteers.requirement q
      WHERE s.status = 'planned' AND s.starts_at > now()
        AND t.kind = 'active' AND k.list = 'expense_kind'`,
    'volunteers.shift s',
    'volunteers.stage t',
    'volunteers.list_item k',
    'volunteers.requirement q',
  );
  const parts = {
    member,
    person,
    role: settled['role'] ?? '',
    stage: settled['stage'] ?? '',
    kind: settled['kind'] ?? '',
    requirement: settled['requirement'] ?? '',
    volunteer: await insertRow(
      client,
      'volunteers.volunteer',
      volunteerRow(tenant, member, person),
    ),
  };
  await insertRow(
    client,
    'volunteers.involvement',
    involvementRow(tenant, parts, { started_on: '2026-01-05' }),
  );
  await insertRow(client, 'volunteers.booking', bookingRow(tenant, parts, settled['shift'] ?? ''));
  // Two, for staff to remove one and the volunteer the other.
  for (const worked_on of ['2026-11-01', '2026-11-08']) {
    await insertRow(client, 'volunteers.hours', hoursRow(tenant, parts, { worked_on }));
  }
  const claim = await insertRow(client, 'volunteers.expense_claim', claimRow(tenant, parts));
  await insertRow(client, 'volunteers.expense_item', claimItemRow(tenant, parts, claim));
  // Two, for staff to remove one and the volunteer the other.
  for (let files = 0; files < 2; files += 1) {
    await insertRow(client, 'volunteers.receipt', receiptRow(tenant, parts, claim, await file()));
  }

  // Recruitment. The demo's applicant is asked to choose an interview time, for a job wanting no file.
  const jobApplication = await one(
    `SELECT c.id AS candidate, c.vacancy_id AS vacancy, w.item_id AS item
       FROM people.candidate c JOIN party.person p ON p.id = c.person_id
       JOIN people.stage t ON t.id = c.stage_id CROSS JOIN people.wanted_document w
      WHERE p.user_id IS NOT NULL AND t.kind = 'interview'`,
    'people.candidate c',
    'party.person p',
    'people.stage t',
    'people.wanted_document w',
  );
  const candidate = {
    member,
    candidate: jobApplication['candidate'] ?? '',
    vacancy: jobApplication['vacancy'] ?? '',
    item: jobApplication['item'] ?? '',
  };
  await insertRow(client, 'people.wanted_document', wantedDocumentRow(tenant, candidate));
  await insertRow(client, 'people.document', documentRow(tenant, candidate, await file()));
  await insertRow(client, 'people.named_referee', namedRefereeRow(tenant, candidate));
  await insertRow(client, 'people.monitoring_response', monitoringRow(tenant, candidate));
  await insertRow(client, 'people.offer', offerRow(tenant, candidate));

  // Membership. The demo's applicant is a member with nothing waiting, and has added no evidence.
  const belonging = await one(
    `SELECT m.id AS member, m.grade_id AS grade, g.id AS other, a.id AS activity
       FROM membership.member m JOIN party.person p ON p.id = m.person_id
       JOIN membership.activity a ON a.member_id = m.id
       JOIN membership.grade g ON g.open AND g.id <> m.grade_id
      WHERE p.user_id IS NOT NULL`,
    'membership.member m',
    'membership.activity a',
    'membership.grade g',
  );
  await make('membership.application', {
    member_id: belonging['member'],
    kind: 'change',
    grade_id: belonging['other'],
    from_grade_id: belonging['grade'],
    source: 'portal',
    message: 'A synthetic message.',
    ...by,
    updated_by: member,
  });
  // Two, for the member to remove one and staff to read the other.
  for (let files = 0; files < 2; files += 1) {
    await make('membership.evidence', {
      member_id: belonging['member'],
      activity_id: belonging['activity'],
      file_id: await file(),
      created_by: member,
    });
  }

  // Organisations, people and CRM.
  await insertRow(client, 'crm.external_reference', referenceRow(tenant, organisation, member));
  const email = await make('crm.logged_email', {
    logged_by: member,
    direction: 'sent',
    subject: 'A synthetic email',
    sent_at: '2026-12-15T09:00:00Z',
    from_address: 'officer@funder.test',
    body: 'Synthetic.',
  });
  await make('crm.logged_email_file', {
    email_id: email,
    position: 1,
    name: 'Accounts 2025.pdf',
    file_id: await file(),
  });
  // A file an applicant sent by email to a conversation on their application.
  const emailed = await one(
    `SELECT m.id, m.thread_id, m.author_person_id FROM app.message m
       JOIN grants.application_message l ON l.thread_id = m.thread_id
       JOIN grants.application a ON a.id = l.application_id
       JOIN party.person p ON p.id = a.applicant_person_id
      WHERE m.author_person_id = a.applicant_person_id AND l.audience_person_id IS NULL
        AND p.user_id IS NOT NULL`,
    'app.message m',
  );
  await make('grants.message_email_file', {
    email_id: await make('grants.message_email', {
      thread_id: emailed['thread_id'],
      person_id: emailed['author_person_id'],
      message_id: emailed['id'],
      from_address: 'applicant@group.test',
      state: 'added',
      received_at: '2026-12-15T09:00:00Z',
    }),
    position: 1,
    name: 'Accounts 2025.pdf',
    file_id: await file(),
  });
  await insertRow(
    client,
    'crm.import_job',
    importJobRow(tenant, await file({ name: 'People.csv', content_type: 'text/csv' }), member),
  );

  await make('crm.relationship_kind', {
    label: 'Mentors',
    from_kind: 'person',
    ...by,
    updated_by: member,
  });

  // Due Diligence.
  const snapshot = await insertRow(
    client,
    'assure.lookup_snapshot',
    snapshotRow(tenant, organisation),
  );
  await insertRow(client, 'assure.lookup_officer', officerRow(tenant, snapshot));
  const run = await one('SELECT id, party_id FROM assure.screening_run', 'assure.screening_run');
  const list = await addList(client);
  await insertRow(
    client,
    'assure.screening_match',
    matchRow(tenant, run['id'] ?? '', run['party_id'] ?? '', list),
  );
  const { id: response } = await one(
    'SELECT id FROM assure.checklist_response',
    'assure.checklist_response',
  );
  await make('assure.checklist_response_file', {
    response_id: response,
    item_id: '0b9f3c1e-5d2a-4b7e-9c1f-2a3b4c5d6e7f',
    file_id: await file(),
    ...by,
  });
  await make('assure.visit_evidence', {
    visit_id: (await one('SELECT id FROM assure.monitoring_visit', 'assure.monitoring_visit'))[
      'id'
    ],
    file_id: await file(),
    caption: 'The hall',
    added_by: member,
  });

  // Field App: every record the demo took out has come back.
  const out = await one(
    `SELECT d.id AS device_id, d.membership_id, v.id AS record_id,
            v.organisation_id AS subject_party_id
       FROM field.device d
       JOIN assure.visit_member w ON w.membership_id = d.membership_id
       JOIN assure.monitoring_visit v ON v.id = w.visit_id
      WHERE d.stopped_at IS NULL`,
    'field.device d',
    'assure.visit_member w',
    'assure.monitoring_visit v',
  );
  for (let copies = 0; copies < 3; copies += 1) {
    await make('field.packet', {
      ...out,
      record_kind: 'assure.visit',
      base: '{}',
      expires_at: '2032-12-15T09:00:00Z',
    });
  }

  // Case Management: one of everything on a case that is open to everyone who works on cases.
  const onCase = {
    case_id: (
      await one(
        `SELECT c.id FROM cases.case c WHERE c.id = (
           SELECT l.id FROM cases.case l WHERE NOT l.restricted AND l.state = 'open'
            ORDER BY ${order('cases.case', 'l', 'DESC')} LIMIT 1)`,
        'cases.case c',
      )
    )['id'],
    ...by,
  };
  const changed = { ...onCase, updated_by: member };
  const goal = await make('cases.goal', { ...changed, title: 'Find a course' });
  await make('cases.action', {
    ...changed,
    goal_id: goal,
    title: 'Ring the college',
    done_by: 'client',
  });
  await make('cases.appointment', {
    ...changed,
    kind: 'review',
    starts_at: '2030-01-15T09:00:00Z',
    membership_id: member,
  });
  await make('cases.assessment', {
    ...changed,
    version_id: (
      await one(
        'SELECT id FROM cases.assessment_version WHERE published_at IS NOT NULL',
        'cases.assessment_version',
      )
    )['id'],
    done_on: '2026-12-15',
  });
  await make('cases.document', {
    ...onCase,
    file_id: await file(),
    title: 'Consent form',
    kind: 'consent',
  });
  await make('cases.flag', { ...onCase, kind: 'health', level: 'note', detail: 'Uses an inhaler' });
  await make('cases.case_access', { ...onCase, kind: 'named', membership_id: member });
  await make('cases.copy_request', { case_id: onCase.case_id, due_on: '2030-01-15' });
  await make('app.break_glass', {
    id: randomUUID(),
    membership_id: member,
    record_type: 'cases.case',
    record_id: onCase.case_id,
    reason_code: 'safeguarding_concern',
    reason_text_ciphertext: randomBytes(48),
    granted_at: '2026-12-15T09:00:00Z',
    expires_at: '2026-12-15T10:00:00Z',
    retain_until: '2032-12-15T09:00:00Z',
  });

  // Impact.
  const result = await one(
    `SELECT i.id AS result_id, i.framework_id FROM impact.result i
       JOIN impact.framework f ON f.id = i.framework_id WHERE f.archived_at IS NULL`,
    'impact.result i',
    'impact.framework f',
  );
  await make('impact.result_evidence', {
    ...result,
    file_id: await file(),
    caption: 'Synthetic survey summary',
    added_by: member,
  });
  const figure = await one(
    `SELECT i.id AS figure_id, i.framework_id FROM impact.reported_figure i
       JOIN impact.framework f ON f.id = i.framework_id WHERE i.state <> 'accepted' AND f.archived_at IS NULL`,
    'impact.reported_figure i',
    'impact.framework f',
  );
  await make('impact.reported_figure_evidence', {
    ...figure,
    file_id: await file(),
    added_by: member,
  });

  // Communications. The demo's stories have no pictures.
  await make('engage.story_picture', {
    story_id: (await one("SELECT id FROM engage.story WHERE state = 'draft'", 'engage.story'))[
      'id'
    ],
    file_id: await file({ name: 'Garden.jpg', content_type: 'image/jpeg' }),
    alt_text: 'A garden with nobody in it',
    usage_right: 'own',
    shows_people: false,
    ...by,
    updated_by: member,
  });

  // Reporting.
  const report = (kind: string) =>
    one(
      `SELECT id AS report_id, version AS report_version FROM insight.report_definition
        WHERE kind = '${kind}'`,
      'insight.report_definition',
    );
  const ran = { outcome: 'shown', ...by, updated_by: member };
  await make('insight.report_run', { ...(await report('warehouse')), kind: 'warehouse', ...ran });
  await make('insight.report_run', {
    ...(await report('monitoring')),
    kind: 'monitoring',
    question: 'ethnicity',
    ...ran,
    outcome: 'refused',
  });
  await make('insight.report_schedule', {
    report_id: (await report('warehouse'))['report_id'],
    frequency: 'weekly',
    day: 1,
    hour: 9,
    recipients: 'me',
    next_send_at: '2030-01-14T09:00:00Z',
    ...by,
    updated_by: member,
  });

  await insertRow(client, 'insight.publication_run', runRow(tenant, member));
  await insertRow(
    client,
    'insight.publication_run',
    runRow(tenant, member, { state: 'prepared', output_file_id: await output() }),
  );

  // The platform.
  const team = await insertRow(client, 'app.team', teamRow(tenant, member));
  await insertRow(client, 'app.team_member', teamMemberRow(tenant, team, member, member));
  await make('app.invitation', {
    email: 'new.colleague@example.org',
    roles: ['analyst'],
    token_hash: randomBytes(32),
  });
  await make('app.embed_origin', { origin: 'https://www.example.org', ...by });
  const warehouseFeed = await make('app.warehouse_feed', {
    name: 'Reporting copy',
    kind: 'bigquery',
    target: JSON.stringify({ project: 'probe-project', dataset: 'probe' }),
    credential: 'hosting',
    schedule: 'daily',
    ...by,
    updated_by: member,
  });
  // More than one, since one of the routes on a source archives it.
  for (const table of ['risk', 'need', 'reach']) {
    await make('app.warehouse_source', {
      feed_id: warehouseFeed,
      name: `Probe ${table}`,
      record: 'organisation',
      table_name: table,
      id_column: 'organisation_id',
      figures: JSON.stringify([
        { key: `wh_${table}`, label: table, help: '', type: 'number', column: table, options: [] },
      ]),
      schedule: 'daily',
      ...by,
      updated_by: member,
    });
  }
  const requests: Record<string, string> = {};
  /** An export that found nothing, which the Word document is still made from. */
  const nothingHeld = Buffer.from(
    JSON.stringify({
      version: 1,
      tenantId: tenant.id,
      subjectPartyId: randomUUID(),
      createdAt: '2030-01-01T09:00:00Z',
      modules: {},
      auditEvents: [],
    } satisfies SubjectAccessExport),
  );
  const made: Record<string, Buffer<ArrayBuffer> | undefined> = {
    subject_access: nothingHeld,
    view_csv_export: STORED,
    board_pack: STORED,
  };
  for (const kind of [
    'subject_access',
    'erasure',
    'audit_log_export',
    'view_csv_export',
    'board_pack',
  ]) {
    const bytes = made[kind];
    const ready =
      bytes !== undefined
        ? {
            status: 'ready',
            output_file_id: await output(bytes),
            completed_at: '2030-01-01T09:00:00Z',
            expires_at: '2030-01-08T09:00:00Z',
          }
        : {};
    requests[kind] = await insertRow(
      client,
      'app.job_request',
      requestRow(tenant, member, { kind, permission: 'grants.applications.read', ...ready }),
    );
  }
  for (const [column, kind] of [
    ['export_job_request_id', 'subject_access'],
    ['erasure_job_request_id', 'erasure'],
  ] as const) {
    await client.query(
      `UPDATE privacy.rights_request SET ${column} = $1
        WHERE id = (SELECT id FROM privacy.rights_request WHERE export_job_request_id IS NULL
                     ORDER BY ${order('privacy.rights_request')} LIMIT 1)`,
      [requests[kind]],
    );
  }
  // Data Protection. Two files for whoever sent the demo's request, for staff to take one back.
  const { id: sent = '' } = await one(
    "SELECT id FROM privacy.rights_request WHERE sent_by IS NOT NULL AND clock_state <> 'closed'",
    'privacy.rights_request',
  );
  for (let files = 0; files < 2; files += 1) {
    await make('privacy.request_file', {
      request_id: sent,
      file_id: await file(),
      created_by: member,
    });
  }
  // Activities. The demo's projects keep no files.
  const { id: project = '' } = await one(
    'SELECT id FROM dca.project WHERE closed_at IS NULL',
    'dca.project',
  );
  await make('dca.document', { project_id: project, file_id: await file(), title: 'Plan', ...by });
  // Payments. The demo is linked to practice accounts, which take no file.
  const { id: accountsLink = '' } = await one(
    "SELECT id FROM finance.accounts_link WHERE status <> 'ended'",
    'finance.accounts_link',
  );
  await make('finance.accounts_file', {
    link_id: accountsLink,
    number: 1,
    records: 1,
    total_minor: 10_000,
    currency: 'GBP',
    first_on: '2026-05-01',
    last_on: '2026-05-01',
    ...by,
  });
  // Fund Accounting. The demo charges no fund, and records nothing a donor said.
  const { fund = '', donor = '' } = await one(
    `SELECT id AS fund, donor_party_id AS donor FROM funds.fund
      WHERE donor_party_id IS NOT NULL AND closed_at IS NULL AND currency = 'GBP'`,
    'funds.fund',
  );
  const rule = await insertRow(
    client,
    'funds.charge_rule',
    ruleRow(tenant, member, { name: 'Administration' }),
  );
  await insertRow(client, 'funds.fund_charge', fundChargeRow(tenant, member, { fund, rule }));
  await insertRow(client, 'funds.entry', entryRow(tenant, member, fund));
  await insertRow(
    client,
    'funds.donor_view',
    donorViewRow(tenant, member, { fund, donor }, { source_id: application.id }),
  );
  // Governance. The demo's policies are all words on the page.
  const policy = await insertRow(
    client,
    'governance.policy',
    policyRow(tenant, member, { staff_read: true, trustees_read: true }),
  );
  await insertRow(
    client,
    'governance.policy_version',
    versionRow(tenant, member, policy, {
      file_id: await file(),
      approved_at: '2026-04-01T09:00:00Z',
      approved_by: member,
      approved_on: '2026-04-01',
      effective_on: '2026-04-01',
    }),
  );
  await make('app.portal_css', {
    draft: 'main p { margin-block: 1rem; }',
    draft_id: randomUUID(),
    drafted_at: '2030-01-01T09:00:00Z',
    drafted_by: member,
  });
  await make('atlas.recipient_match', {
    organisation_id: organisation,
    recipient_ref: 'made-up-1',
    recipient_name: 'Synthetic community trust',
    same: true,
    ...by,
    updated_by: member,
  });
  const provider = await make('auth.sso_provider', {
    kind: 'saml',
    name: 'Staff sign-in',
    entity_id: 'https://idp.example.test/walk',
    sso_url: 'https://idp.example.test/sso',
    certificates: ['-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU\n-----END CERTIFICATE-----'],
    mfa_contexts: [],
    ...by,
    updated_by: member,
  });
  await make('auth.sso_domain', {
    provider_id: provider,
    domain: 'walk.example.test',
    dns_token: 'A'.repeat(43),
    ...by,
    updated_by: member,
  });
  for (const table of checked) await client.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
}
