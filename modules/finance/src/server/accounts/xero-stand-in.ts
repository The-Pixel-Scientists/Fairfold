// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stand-in for Xero, for the tests: the parts of its accounting API the
// adapter calls, in memory, answering as Xero's own documentation says it
// does. It signs in one app, keeps what it is sent, and refuses what Xero
// refuses: a journal that does not balance, an account it has no code for,
// a bank entry that comes to nothing or less, and a payment against a bill
// no one has approved. As Xero does, it leaves out a tracking option it does
// not know and says nothing of it. No test calls Xero.

type Json = Record<string, unknown>;

export const standInApp = {
  accountName: 'SYNTHETICCLIENTID0001',
  secret: 'synthetic-client-secret',
};

const TOKEN_URL = 'https://identity.xero.com/connect/token';
const API = 'https://api.xero.com/api.xro/2.0/';

export const standInBank = '0b0b0b0b-0000-4000-8000-000000000001';
export const standInCategories = {
  fund: 'cafecafe-0000-4000-8000-000000000001',
  restricted: 'cafecafe-0000-4000-8000-0000000000a1',
  unrestricted: 'cafecafe-0000-4000-8000-0000000000a2',
};

const ACCOUNTS = [
  { AccountID: standInBank, Name: 'Current account', Type: 'BANK', Class: 'ASSET' },
  { AccountID: 'a1', Code: '300', Name: 'Grants awarded', Type: 'EXPENSE', Class: 'EXPENSE' },
  { AccountID: 'a2', Code: '310', Name: 'Youth grants', Type: 'EXPENSE', Class: 'EXPENSE' },
  { AccountID: 'a6', Code: '320', Name: 'Our own projects', Type: 'EXPENSE', Class: 'EXPENSE' },
  { AccountID: 'a3', Code: '840', Name: 'Grants payable', Type: 'CURRLIAB', Class: 'LIABILITY' },
  { AccountID: 'a7', Code: '200', Name: 'Donations', Type: 'REVENUE', Class: 'REVENUE' },
  { AccountID: 'a8', Code: '410', Name: 'Payment fees', Type: 'EXPENSE', Class: 'EXPENSE' },
  { AccountID: 'a4', Code: '260', Name: 'Grants returned', Type: 'REVENUE', Class: 'REVENUE' },
  {
    AccountID: 'a5',
    Code: '800',
    Name: 'Accounts payable',
    Type: 'CURRLIAB',
    Class: 'LIABILITY',
    SystemAccount: 'CREDITORS',
  },
  // Those its demo company refuses a journal to.
  ...[
    ['497', 'Bank revaluations', 'BANKCURRENCYGAIN'],
    ['498', 'Unrealised currency gains', 'UNREALISEDCURRENCYGAIN'],
    ['801', 'Unpaid expense claims', 'UNPAIDEXPCLM'],
    ['803', 'Wages payable', 'WAGEPAYABLES'],
    ['877', 'Tracking transfers', 'TRACKINGTRANSFERS'],
  ].map(([Code = '', Name = '', SystemAccount = '']) => ({
    AccountID: `own-${Code}`,
    Code,
    Name,
    Type: 'CURRLIAB',
    Class: 'LIABILITY',
    SystemAccount,
  })),
];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const invalid = (...messages: string[]): Response =>
  json(
    {
      ErrorNumber: 10,
      Type: 'ValidationException',
      Message: 'A validation exception occurred',
      Elements: [{ ValidationErrors: messages.map((Message) => ({ Message })) }],
    },
    400,
  );

const ids = {
  Contacts: 'ContactID',
  Invoices: 'InvoiceID',
  Payments: 'PaymentID',
  BankTransactions: 'BankTransactionID',
  ManualJournals: 'ManualJournalID',
} as const;
type Kept = keyof typeof ids;

export class XeroStandIn {
  readonly kept: Record<Kept, Json[]> = {
    Contacts: [],
    Invoices: [],
    Payments: [],
    BankTransactions: [],
    ManualJournals: [],
  };
  /** Each request made, as method and path, with no query. */
  readonly calls: string[] = [];
  /** Answers given before any other, one for each API request. */
  readonly next: (() => Response | Promise<Response>)[] = [];
  /** The options of its one tracking category, which someone can rename or put away. */
  readonly options = [
    { TrackingOptionID: standInCategories.restricted, Name: 'Restricted', Status: 'ACTIVE' },
    { TrackingOptionID: standInCategories.unrestricted, Name: 'Unrestricted', Status: 'ACTIVE' },
    { TrackingOptionID: 'cafe-old', Name: 'Old fund', Status: 'ARCHIVED' },
  ];
  #tokens = 0;
  #made = 0;
  readonly #answered = new Map<string, Json>();

  /** Makes every token it has given out so far run out. */
  expire(): void {
    this.#tokens += 1;
  }

  /** The record of `kind` with this id. */
  get(kind: Kept, id: string): Json | undefined {
    return this.kept[kind].find((item) => item[ids[kind]] === id);
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : '';
    if (url.href === TOKEN_URL) return this.#token(headers, body);
    if (!url.href.startsWith(API)) throw new TypeError('fetch failed');
    const path = url.pathname.slice(new URL(API).pathname.length);
    this.calls.push(`${init.method ?? 'GET'} ${path}`);
    const scripted = this.next.shift();
    if (scripted !== undefined) return scripted();
    if (headers.get('authorization') !== `Bearer token-${String(this.#tokens)}`) {
      return json({ Title: 'Unauthorized' }, 401);
    }
    if (init.method === 'PUT') {
      return this.#put(path as Kept, JSON.parse(body) as Json, headers.get('idempotency-key'));
    }
    return this.#get(path, url.searchParams);
  };

  #token(headers: Headers, body: string): Response {
    const { accountName, secret } = standInApp;
    const basic = `Basic ${Buffer.from(`${accountName}:${secret}`).toString('base64')}`;
    const form = new URLSearchParams(body);
    if (headers.get('authorization') !== basic) return json({ error: 'invalid_client' }, 400);
    if (form.get('grant_type') !== 'client_credentials') {
      return json({ error: 'unsupported_grant_type' }, 400);
    }
    return json({
      access_token: `token-${String(this.#tokens)}`,
      expires_in: 1800,
      token_type: 'Bearer',
      scope: form.get('scope'),
    });
  }

  #get(path: string, query: URLSearchParams): Response {
    if (path === 'Organisation') {
      return json({ Organisations: [{ Name: 'Synthetic Giving', BaseCurrency: 'GBP' }] });
    }
    if (path === 'Accounts') return json({ Accounts: ACCOUNTS });
    if (path === 'TrackingCategories') {
      return json({
        TrackingCategories: [
          {
            TrackingCategoryID: standInCategories.fund,
            Name: 'Fund',
            Status: 'ACTIVE',
            Options: this.options,
          },
        ],
      });
    }
    const kind = path as Kept;
    if (!(kind in ids)) return json({}, 404);
    const named = query.get('IDs')?.split(',');
    const numbers = query.get('InvoiceNumbers')?.split(',');
    const where = query.get('where');
    const found = this.kept[kind].filter((item) => {
      if (named !== undefined) return named.includes(String(item[ids[kind]]));
      if (numbers !== undefined) return numbers.includes(String(item['InvoiceNumber']));
      return where === null || where.split(' OR ').some((clause) => holds(item, clause));
    });
    return json({ [kind]: found });
  }

  #put(kind: Kept, body: Json, key: string | null): Response {
    const before = key === null ? undefined : this.#answered.get(key);
    if (before !== undefined) return json({ [kind]: [before] });
    const [sent] = body[kind] as Json[];
    if (sent === undefined) return invalid('Nothing was sent');
    const problem = this.#problemWith(kind, sent);
    if (problem !== undefined) return invalid(problem);
    this.#made += 1;
    for (const line of (sent['LineItems'] ?? sent['JournalLines'] ?? []) as Json[]) {
      line['Tracking'] = ((line['Tracking'] ?? []) as Json[]).filter((one) =>
        this.options.some(
          (option) =>
            option.TrackingOptionID === one['TrackingOptionID'] || option.Name === one['Option'],
        ),
      );
    }
    const made: Json = {
      Status: 'AUTHORISED',
      ...sent,
      [ids[kind]]: `00000000-0000-4000-9000-${String(this.#made).padStart(12, '0')}`,
    };
    this.kept[kind].push(made);
    if (kind === 'Payments') {
      const invoice = this.get('Invoices', String((sent['Invoice'] as Json)['InvoiceID']));
      if (invoice !== undefined) {
        invoice['Status'] = 'PAID';
        invoice['FullyPaidOnDate'] = `/Date(${String(Date.parse(String(sent['Date'])))}+0000)/`;
      }
    }
    if (key !== null) this.#answered.set(key, made);
    return json({ [kind]: [made] });
  }

  #problemWith(kind: Kept, sent: Json): string | undefined {
    const lines = (sent['LineItems'] ?? sent['JournalLines'] ?? []) as Json[];
    const unknown = lines.find(
      (line) =>
        !ACCOUNTS.some(
          (account) => account.Code === line['AccountCode'] && !('SystemAccount' in account),
        ),
    );
    if (unknown !== undefined) {
      return `Account code '${String(unknown['AccountCode'])}' is not a valid code for this document.`;
    }
    if (kind === 'ManualJournals') {
      const total = lines.reduce(
        (sum, line) => sum + Math.round(Number(line['LineAmount']) * 100),
        0,
      );
      if (total !== 0) return 'The total debits must equal total credits.';
    }
    if (kind === 'BankTransactions') {
      const total = lines.reduce(
        (sum, line) => sum + Math.round(Number(line['UnitAmount']) * 100),
        0,
      );
      if (total <= 0) return 'The transaction total must be greater than zero.';
    }
    if (kind === 'Payments') {
      const invoice = this.get('Invoices', String((sent['Invoice'] as Json)['InvoiceID']));
      if (invoice?.['Status'] !== 'AUTHORISED') {
        return 'Invoice not of valid status for creation of payment';
      }
    }
    if (
      kind === 'Contacts' &&
      this.kept.Contacts.some((contact) => contact['Name'] === sent['Name'])
    ) {
      return 'The contact name must be unique across all active contacts.';
    }
    return undefined;
  }
}

/** Whether an item meets one clause of the filters the adapter sends. */
function holds(item: Json, clause: string): boolean {
  const equal = /^(\w+)==(?:guid\()?"((?:[^"\\]|\\.)*)"\)?$/.exec(clause);
  const text = (value = '') => value.replaceAll('\\"', '"');
  if (equal !== null) return item[equal[1] ?? ''] === text(equal[2]);
  const starts = /^(\w+)\.StartsWith\("([^"]*)"\)$/.exec(clause);
  return starts !== null && String(item[starts[1] ?? '']).startsWith(text(starts[2]));
}
