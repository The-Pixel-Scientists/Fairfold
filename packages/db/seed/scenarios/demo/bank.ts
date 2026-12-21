// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bank details for the first two UK payees waiting in Payments, so a payment
// run can be shown from start to finish: made, approved, released as a
// payment file and marked paid (ADR 0043, ADR 0051), and for each payee
// abroad an IBAN (ADR 0063).
//
// Each account is plainly invented: a sort code beginning 00-99, which no
// bank uses, and an account number counted up from 12345678; abroad, an
// IBAN and BIC at a bank called DEMO, which no bank is. Each was
// entered by whoever prepares payments, verified by phone by whoever
// approves them, and approved long enough ago for its cooling-off period
// to have ended.
//
// The values are sealed as the API seals them (apps/api/src/modules/
// finance-seal.ts, which a test there checks this against), under the
// demo's own TPS_BANK_DETAILS_SECRET, so the API can open them for the
// payment file and for anyone allowed to reveal them. Without that secret
// the seed writes no bank details, and Payments shows the payees waiting.

import { createCipheriv, createHmac, hkdfSync, randomBytes, randomUUID } from 'node:crypto';

import { readSecret, type Env } from '../../../src/settings.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const NAME = 'TPS_BANK_DETAILS_SECRET';
/** The demo seals with key version 1 only. */
const KEY_VERSION = 1;
const TABLE = 'finance.bank_account_version';

type Column = 'account_name' | 'sort_code' | 'account_number' | 'roll_number' | 'bank_code';

/** An invented IBAN for a payee abroad, by country: a bank called DEMO, with valid check digits. */
const IBANS: Readonly<Record<string, { readonly iban: string; readonly bic: string }>> = {
  NL: { iban: 'NL95DEMO0012345678', bic: 'DEMONL2A' },
};

/** The demo's bank details secret, or undefined when none is set. */
export function readBankDetailsSecret(env: Env): string | undefined {
  if (!env[NAME] && !env[`${NAME}_FILE`]) return undefined;
  const current = env[`${NAME}_CURRENT`];
  if (current && current !== String(KEY_VERSION)) {
    throw new Error(`The demo seed seals with ${NAME} version 1 only; unset ${NAME}_CURRENT.`);
  }
  return readSecret(env, NAME);
}

const derive = (secret: string, salt: string, info: string): Buffer =>
  Buffer.from(hkdfSync('sha256', secret, salt, info, 32));

/** A value sealed for one column of one version in one tenant, as the API seals it. */
export function sealForDemo(
  secret: string,
  place: { readonly column: Column; readonly versionId: string; readonly tenantId: string },
  value: string,
): Buffer {
  const nonce = randomBytes(12);
  const key = derive(secret, '', 'tps-finance-bank-details');
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from([TABLE, place.column, place.versionId, place.tenantId].join('\0')));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

/** The account's fingerprint in one tenant, as the API makes it, with no roll number. */
export function fingerprintForDemo(
  secret: string,
  tenantId: string,
  sortCode: string,
  accountNumber: string,
): Buffer {
  const key = derive(secret, tenantId, 'tps-finance-bank-fingerprint');
  return createHmac('sha256', key).update([sortCode, accountNumber, ''].join('\0')).digest();
}

/** The first member holding `role`, which writePaymentRoles() gave. */
export async function holder(writer: PartWriter, role: string): Promise<string> {
  const { rows } = await writer.client.query<{ id: string }>(
    'SELECT id FROM app.membership WHERE tenant_id = $1 AND $2 = ANY (roles) ORDER BY created_at, id LIMIT 1',
    [writer.tenantId, role],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`The demo funder has no member with ${role}.`);
  return id;
}

/**
 * The two members who approve payments, never the one who prepares them:
 * bank details need two approvers, and each checks the details by phone.
 */
export async function approversOf(writer: PartWriter): Promise<readonly [string, string]> {
  const preparer = await holder(writer, 'payments_preparer');
  const { rows } = await writer.client.query<{ id: string }>(
    `SELECT id FROM app.membership
      WHERE tenant_id = $1 AND 'payments_approver' = ANY (roles) AND id <> $2
      ORDER BY created_at, id LIMIT 2`,
    [writer.tenantId, preparer],
  );
  const [first, second] = rows.map(({ id }) => id);
  if (first === undefined || second === undefined) {
    throw new Error('The demo funder needs two payment approvers.');
  }
  return [first, second];
}

/** Run after writeTools(): the payees are those Payments is waiting to pay. */
export async function writeBankDetails(writer: PartWriter, secret: string): Promise<void> {
  const { client, tenantId } = writer;
  const { rows: payees } = await client.query<{ party_id: string; name: string }>(
    `SELECT o.id AS party_id, o.name
       FROM finance.payment_request r
       JOIN party.organisation o ON o.id = r.payee_party_id
      WHERE r.tenant_id = $1 AND r.status = 'requested' AND o.address_country_code = 'GB'
      GROUP BY o.id, o.name
      ORDER BY min(r.due_on), o.name
      LIMIT 2`,
    [tenantId],
  );
  if (payees.length === 0) throw new Error('The demo funder has no payee waiting in Payments.');
  const { rows: abroad } = await client.query<{
    party_id: string;
    name: string;
    country: string;
  }>(
    `SELECT DISTINCT o.id AS party_id, o.name, o.address_country_code AS country
       FROM finance.payment_request r
       JOIN party.organisation o ON o.id = r.payee_party_id
      WHERE r.tenant_id = $1 AND r.status = 'requested' AND o.address_country_code <> 'GB'
      ORDER BY o.name`,
    [tenantId],
  );

  const enteredBy = await holder(writer, 'payments_preparer');
  const verifiedBy = await approversOf(writer);

  await backdated(client, BANK_TRIGGERS, async () => {
    for (const [index, payee] of payees.entries()) {
      await writeBankVersion(writer, secret, {
        payee,
        index,
        entered: new Date(Date.now() - (30 + index) * DAY),
        enteredBy,
        verifiedBy,
      });
    }
    for (const [index, payee] of abroad.entries()) {
      const account = IBANS[payee.country];
      if (account === undefined) throw new Error(`The demo has no IBAN for ${payee.country}.`);
      await writeIbanVersion(writer, secret, {
        payee,
        account,
        entered: new Date(Date.now() - (20 + index) * DAY),
        enteredBy,
        verifiedBy,
      });
    }
  });
}

/**
 * A payee's approved IBAN, entered on `entered` and checked by phone, as
 * writeBankVersion() does for a UK account. Confirmation of Payee is a UK
 * service, so none is taken. Call it inside backdated(BANK_TRIGGERS).
 */
async function writeIbanVersion(
  writer: PartWriter,
  secret: string,
  {
    payee,
    account,
    entered,
    enteredBy,
    verifiedBy,
  }: {
    readonly payee: { readonly party_id: string; readonly name: string; readonly country: string };
    readonly account: { readonly iban: string; readonly bic: string };
    readonly entered: Date;
    readonly enteredBy: string;
    readonly verifiedBy: readonly string[];
  },
): Promise<void> {
  const { insert, tenantId } = writer;
  const versionId = randomUUID();
  const seal = (column: Column, value: string) =>
    sealForDemo(secret, { column, versionId, tenantId }, value);
  const approved = new Date(entered.getTime() + DAY);
  await insert(TABLE, {
    tenant_id: tenantId,
    id: versionId,
    payee_party_id: payee.party_id,
    kind: 'iban',
    country: payee.country,
    bic: account.bic,
    account_name: seal('account_name', payee.name),
    account_number: seal('account_number', account.iban),
    key_version: KEY_VERSION,
    account_last4: account.iban.slice(-4),
    // As the API fingerprints an IBAN: IBAN where a sort code goes.
    fingerprint: fingerprintForDemo(secret, tenantId, 'IBAN', account.iban),
    cop_result: 'not_checked',
    status: 'approved',
    proposed_by: enteredBy,
    proposed_at: entered,
    approved_at: approved,
    active_from: new Date(approved.getTime() + 5 * DAY),
  });
  for (const [order, member] of verifiedBy.entries()) {
    await insert('finance.bank_account_verification', {
      tenant_id: tenantId,
      version_id: versionId,
      verified_by: member,
      method: 'phone_on_record',
      verified_at: new Date(approved.getTime() - (verifiedBy.length - 1 - order) * 3_600_000),
    });
  }
}

/** The triggers a seeded version and its check pass by: no session is open, and each keeps its own times. */
export const BANK_TRIGGERS = [
  [TABLE, 'check_bank_account_version_insert'],
  ['finance.bank_account_verification', 'check_bank_account_verification'],
] as const;

export interface BankVersion {
  readonly payee: { readonly party_id: string; readonly name: string };
  /** Counts the payees, for an account number of their own; the first two keep 00-99-01 and 00-99-02. */
  readonly index: number;
  readonly entered: Date;
  readonly enteredBy: string;
  /** Each approver, who checked the details by phone before approving them. */
  readonly verifiedBy: readonly string[];
}

/**
 * One payee's approved bank details, entered on `entered`, checked by phone
 * and approved a day later, in use five days after that. Call it inside
 * backdated(BANK_TRIGGERS). Gives the version's id and when it came into use.
 */
export async function writeBankVersion(
  writer: PartWriter,
  secret: string,
  { payee, index, entered, enteredBy, verifiedBy }: BankVersion,
): Promise<{ id: string; activeFrom: Date }> {
  const { insert, tenantId } = writer;
  const versionId = randomUUID();
  const sortCode = `0099${String((index % 99) + 1).padStart(2, '0')}`;
  const accountNumber = String(12_345_678 + index);
  const seal = (column: Column, value: string) =>
    sealForDemo(secret, { column, versionId, tenantId }, value);
  const approved = new Date(entered.getTime() + DAY);
  // Three working days at most is five calendar days.
  const activeFrom = new Date(approved.getTime() + 5 * DAY);
  await insert(TABLE, {
    tenant_id: tenantId,
    id: versionId,
    payee_party_id: payee.party_id,
    account_name: seal('account_name', payee.name),
    sort_code: seal('sort_code', sortCode),
    account_number: seal('account_number', accountNumber),
    key_version: KEY_VERSION,
    account_last4: accountNumber.slice(-4),
    fingerprint: fingerprintForDemo(secret, tenantId, sortCode, accountNumber),
    cop_result: 'match',
    status: 'approved',
    proposed_by: enteredBy,
    proposed_at: entered,
    approved_at: approved,
    active_from: activeFrom,
  });
  for (const [order, member] of verifiedBy.entries()) {
    await insert('finance.bank_account_verification', {
      tenant_id: tenantId,
      version_id: versionId,
      verified_by: member,
      method: 'phone_on_record',
      verified_at: new Date(approved.getTime() - (verifiedBy.length - 1 - order) * 3_600_000),
    });
  }
  return { id: versionId, activeFrom };
}
