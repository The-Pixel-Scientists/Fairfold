// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stand-in for Sage Intacct, for the tests: the parts of its REST API the
// adapter calls, in memory, answering as Sage's published specification
// says it does. It signs in one app as one user, keeps the entries it is
// sent, and refuses what Intacct refuses: an entry that does not balance,
// an account or journal it does not have and one that takes no entry of its
// own. No test calls Sage.

type Json = Record<string, unknown>;

export const intacctApp = {
  accountName: 'synthetic01.app.sage.com',
  secret: 'synthetic-client-secret',
  signInAs: 'fairfold@Synthetic-Giving|HQ',
};

const API = 'https://api.intacct.com/ia/api/v1';
const active = { status: 'active' };

const account = (
  id: string,
  name: string,
  accountType: string,
  normalBalance: string,
  disallowDirectPosting = false,
) => ({ key: id, id, name, accountType, normalBalance, disallowDirectPosting, ...active });

const OBJECTS: Readonly<Record<string, readonly Json[]>> = {
  'general-ledger/account': [
    account('1000', 'Current account', 'balanceSheet', 'debit'),
    account('1200', 'Loans to grantees', 'balanceSheet', 'debit'),
    account('2100', 'Grants payable', 'balanceSheet', 'credit'),
    account('2000', 'Trade creditors', 'balanceSheet', 'credit', true),
    account('4300', 'Grants returned', 'incomeStatement', 'credit'),
    account('6000', 'Grants awarded', 'incomeStatement', 'debit'),
    { ...account('6999', 'Old grants', 'incomeStatement', 'debit'), status: 'inactive' },
  ],
  'cash-management/checking-account': [{ key: '1', 'accounting.glAccount.id': '1000', ...active }],
  'cash-management/savings-account': [],
  'general-ledger/journal': [
    { key: '3', id: 'GJ', name: 'General journal', disallowDirectPosting: false, ...active },
    { key: '4', id: 'APJ', name: 'Purchases journal', disallowDirectPosting: true, ...active },
  ],
  'company-config/department': [
    { key: '11', id: 'DEP 1', name: 'Communities', ...active },
    { key: '12', id: 'DEP 2', name: 'Young people', ...active },
  ],
  'company-config/location': [{ key: '11', id: 'HQ', name: 'Head office', ...active }],
  'platform-apps/nsp::fund': [
    { key: '7', id: 'R', name: 'Restricted' },
    { key: '8', id: 'U', name: 'Unrestricted' },
  ],
};

const dimension = (label: string, dimensionEndpoint: string, more: Json = {}): Json => ({
  dimensionName: label.toUpperCase(),
  dimensionLabel: label,
  termName: label,
  isUserDefinedDimension: false,
  isEnabledInGL: true,
  dimensionEndpoint,
  ...more,
});
const DIMENSIONS: readonly Json[] = [
  dimension('Department', '/objects/company-config/department', { termName: 'Programme' }),
  dimension('Location', '/objects/company-config/location'),
  dimension('Vendor', '/objects/accounts-payable/vendor'),
  dimension('Class', '/objects/company-config/class', { isEnabledInGL: false }),
  dimension('Fund', '/objects/platform-apps/nsp::fund', { isUserDefinedDimension: true }),
];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const refused = (message: string, status = 422): Response =>
  json(
    {
      'ia::result': {
        'ia::error': {
          code: 'invalidRequest',
          message: 'POST request to journal-entry failed',
          errorId: 'REST-1200',
          details: [{ code: 'invalidRequest', message }],
        },
      },
      'ia::meta': { totalCount: 1, totalSuccess: 0, totalError: 1 },
    },
    status,
  );

export class IntacctStandIn {
  readonly entries: Json[] = [];
  /** Each request made, as method and what was asked of. */
  readonly calls: string[] = [];
  /** Answers given before any other, one for each API request. */
  readonly next: (() => Response | Promise<Response>)[] = [];
  /** Objects this user may not read. */
  readonly hidden = new Set<string>();
  /** The most rows it gives in one answer. */
  page = 1000;
  #tokens = 0;
  readonly #answered = new Map<string, Json>();

  /** Makes every token it has given out so far run out. */
  expire(): void {
    this.#tokens += 1;
  }

  get(key: string): Json | undefined {
    return this.entries.find((entry) => entry['key'] === key);
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(API)) throw new TypeError('fetch failed');
    const path = url.slice(API.length);
    const headers = new Headers(init.headers);
    const body = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Json;
    if (path === '/oauth2/token') return this.#token(body);
    this.calls.push(
      path === '/services/core/query'
        ? `QUERY ${String(body['object'])}`
        : `${init.method ?? 'GET'} ${path}`,
    );
    const scripted = this.next.shift();
    if (scripted !== undefined) return scripted();
    if (headers.get('authorization') !== `Bearer token-${String(this.#tokens)}`) {
      return json({ 'ia::result': { 'ia::error': { code: 'unauthorized' } } }, 401);
    }
    if (path === '/services/company-config/dimensions/list') {
      return json({ 'ia::result': DIMENSIONS, 'ia::meta': { totalCount: DIMENSIONS.length } });
    }
    if (path === '/services/core/query') return this.#query(body);
    if (path === '/objects/general-ledger/journal-entry') {
      return this.#post(body, headers.get('idempotency-key'));
    }
    return refused('No such object.', 404);
  };

  #token(body: Json): Response {
    const { accountName, secret, signInAs } = intacctApp;
    if (
      body['grant_type'] !== 'client_credentials' ||
      body['client_id'] !== accountName ||
      body['client_secret'] !== secret ||
      body['username'] !== signInAs
    ) {
      return json({ error: 'invalid_client' }, 401);
    }
    return json({
      token_type: 'Bearer',
      access_token: `token-${String(this.#tokens)}`,
      expires_in: 43_200,
    });
  }

  #query({ object, fields, filters, start, size }: Json): Response {
    const name = String(object);
    if (this.hidden.has(name)) return json({ 'ia::result': { 'ia::error': {} } }, 403);
    const rows = name === 'general-ledger/journal-entry' ? this.entries : OBJECTS[name];
    if (rows === undefined) return refused(`${name} is not an object.`, 400);
    const found = rows.filter((row) => (filters as Json[]).every((filter) => meets(row, filter)));
    const from = Number(start);
    const most = Math.min(Number(size), this.page);
    const page = found.slice(from - 1, from - 1 + most);
    const wanted = fields as string[];
    return json({
      'ia::result': page.map((row) =>
        Object.fromEntries(wanted.map((field) => [field, row[field] ?? null])),
      ),
      'ia::meta': {
        totalCount: found.length,
        start: from,
        pageSize: most,
        next: from - 1 + most < found.length ? from + most : null,
        previous: null,
      },
    });
  }

  #post(sent: Json, idempotencyKey: string | null): Response {
    const before = idempotencyKey === null ? undefined : this.#answered.get(idempotencyKey);
    const answer = (entry: Json) =>
      json(
        {
          'ia::result': { key: entry['key'], id: entry['key'], href: '/objects/synthetic' },
          'ia::meta': { totalCount: 1, totalSuccess: 1, totalError: 0 },
        },
        201,
      );
    if (before !== undefined) return answer(before);
    const problem = problemWith(sent);
    if (problem !== undefined) return refused(problem);
    const entry = { state: 'posted', ...sent, key: String(500 + this.entries.length) };
    this.entries.push(entry);
    if (idempotencyKey !== null) this.#answered.set(idempotencyKey, entry);
    return answer(entry);
  }
}

const idOf = (reference: unknown): string => String((reference as Json | undefined)?.['id']);

function problemWith(sent: Json): string | undefined {
  const { glJournal, state, description, referenceNumber } = sent;
  if (state !== undefined && state !== 'draft') return 'State can only be draft.';
  const journal = OBJECTS['general-ledger/journal']?.find(({ id }) => id === idOf(glJournal));
  if (journal === undefined || journal['disallowDirectPosting'] === true) {
    return `Journal ${idOf(glJournal)} does not take this entry.`;
  }
  if (String(description).length > 80 || String(referenceNumber).length > 20) {
    return 'Too long.';
  }
  const lines = sent['lines'] as Json[];
  let total = 0;
  for (const { txnType, txnAmount, glAccount, dimensions } of lines) {
    const account = OBJECTS['general-ledger/account']?.find(({ id }) => id === idOf(glAccount));
    if (account === undefined || account['disallowDirectPosting'] === true) {
      return `Account ${idOf(glAccount)} is not valid.`;
    }
    if (typeof txnAmount !== 'string' || !/^\d+\.\d\d$/.test(txnAmount)) return 'Bad amount.';
    total += Math.round(Number(txnAmount) * 100) * (txnType === 'debit' ? 1 : -1);
    for (const [name, value] of Object.entries(dimensions as Json)) {
      const object = DIMENSIONS.map(({ dimensionEndpoint }) => String(dimensionEndpoint)).find(
        (endpoint) => endpoint.endsWith(`/${name}`),
      );
      const values = OBJECTS[object?.slice('/objects/'.length) ?? ''] ?? [];
      if (!values.some(({ key }) => key === (value as Json)['key'])) return `No such ${name}.`;
    }
  }
  return total === 0 ? undefined : 'Transactions do not balance.';
}

/** Whether a row meets one filter the adapter sends. */
function meets(row: Json, { $eq, $in }: Json): boolean {
  if ($eq !== undefined) {
    return Object.entries($eq as Json).every(([field, value]) => row[field] === value);
  }
  return Object.entries($in as Record<string, unknown[]>).every(([field, values]) =>
    values.includes(row[field]),
  );
}
