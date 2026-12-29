// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stand-in for QuickBooks Online, for the tests: the parts of Intuit's
// sign-in and accounting API the adapter calls, in memory, answering as
// Intuit's published schema and libraries say they do. A code works once,
// and a renewed token ends the one before. It refuses what QuickBooks
// refuses: a journal that does not balance, an account it does not have, a
// name that is taken and a payment against a bill that is gone. No test
// calls QuickBooks.

type Json = Record<string, unknown>;

export const quickbooksApp = {
  accountName: 'ABsyntheticClientId0001',
  secret: 'synthetic-client-secret',
};
export const quickbooksCompany = '4620816365000000001';
export const quickbooksReturn = 'https://console.example.org/synthetic/payments/accounts/connected';

const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const HOSTS = {
  live: 'https://quickbooks.api.intuit.com',
  test: 'https://sandbox-quickbooks.api.intuit.com',
};

const account = (Id: string, Name: string, AccountType: string, Classification: string) => ({
  Id,
  Name,
  FullyQualifiedName: Name,
  AccountType,
  Classification,
  Active: true,
});
const ACCOUNTS: readonly Json[] = [
  account('35', 'Current account', 'Bank', 'Asset'),
  { ...account('60', 'Grants awarded', 'Expense', 'Expense'), AcctNum: '5000' },
  account('61', 'Youth grants', 'Expense', 'Expense'),
  account('80', 'Grants payable', 'Other Current Liability', 'Liability'),
  account('90', 'Grants returned', 'Income', 'Revenue'),
  account('33', 'Creditors', 'Accounts Payable', 'Liability'),
  account('84', 'Debtors', 'Accounts Receivable', 'Asset'),
];
const CLASSES: readonly Json[] = [
  { Id: '5000000000000000001', Name: 'Restricted', FullyQualifiedName: 'Restricted', Active: true },
  {
    Id: '5000000000000000002',
    Name: 'Core',
    FullyQualifiedName: 'Unrestricted:Core',
    Active: true,
  },
];

const made = [
  'Bill',
  'BillPayment',
  'Customer',
  'Deposit',
  'Invoice',
  'Item',
  'JournalEntry',
  'Payment',
  'Purchase',
  'Vendor',
] as const;
type Kept = (typeof made)[number];

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fault = (code: string, Message: string, Detail = Message, status = 400): Response =>
  json({ Fault: { Error: [{ Message, Detail, code }], type: 'ValidationFault' } }, status);

const valueOf = (reference: unknown): string => {
  const { value } = (reference ?? {}) as Json;
  return typeof value === 'string' ? value : '';
};
const cents = (amount: unknown): number => Math.round(Number(amount) * 100);

export class QuickbooksStandIn {
  readonly kept = Object.fromEntries(made.map((kind) => [kind, []])) as unknown as Record<
    Kept,
    Json[]
  >;
  /** Each request made, as method and what was asked of. */
  readonly calls: string[] = [];
  /** Answers given before any other, one for each API request. */
  readonly next: (() => Response | Promise<Response>)[] = [];
  company: Json = { Id: '1', CompanyName: 'Synthetic Giving', Country: 'GB' };
  classes = true;
  /** Where its app says a member may be sent back to. */
  returnTo = quickbooksReturn;
  /** How long it says each token lasts. */
  seconds = 3600;
  readonly host: string;
  #codes = 0;
  #tokens = 0;
  #made = 0;
  readonly #open = new Set<string>();
  readonly #answered = new Map<string, Json>();

  constructor({ testCompany = false } = {}) {
    this.host = testCompany ? HOSTS.test : HOSTS.live;
  }

  /** What a member who signed in comes back with. */
  code(): string {
    this.#codes += 1;
    const code = `AB-code-${String(this.#codes)}`;
    this.#open.add(code);
    return code;
  }

  /** Makes the token in use run out before its time. */
  expire(): void {
    this.#open.delete(`access-${String(this.#tokens)}`);
  }

  /** Ends the member's sign-in, as they can in QuickBooks. */
  disconnect(): void {
    this.#open.clear();
  }

  get(kind: Kept, id: string): Json | undefined {
    return this.kept[kind].find((item) => item['Id'] === id);
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : '';
    if (url.href === TOKEN_URL) return this.#token(headers, new URLSearchParams(body));
    const at = `/v3/company/${quickbooksCompany}/`;
    if (url.origin !== this.host || !url.pathname.startsWith(at)) {
      throw new TypeError('fetch failed');
    }
    const path = url.pathname.slice(at.length);
    const query = url.searchParams.get('query') ?? '';
    this.calls.push(
      path === 'query' ? `GET ${query.split(' ')[3] ?? ''}` : `${init.method ?? 'GET'} ${path}`,
    );
    const scripted = this.next.shift();
    if (scripted !== undefined) return scripted();
    if (!this.#open.has((headers.get('authorization') ?? '').replace('Bearer ', ''))) {
      return fault(
        '3200',
        'message=AuthenticationFailed; errorCode=003200; statusCode=401',
        '',
        401,
      );
    }
    if (url.searchParams.get('minorversion') === null) return fault('2010', 'No version');
    if (path === 'query') return this.#query(query);
    const kind = made.find((one) => one.toLowerCase() === path);
    if (kind === undefined) return fault('2010', 'Unsupported Operation');
    return this.#make(kind, JSON.parse(body) as Json, url.searchParams.get('requestid'));
  };

  #token(headers: Headers, form: URLSearchParams): Response {
    const { accountName, secret } = quickbooksApp;
    const basic = `Basic ${Buffer.from(`${accountName}:${secret}`).toString('base64')}`;
    if (headers.get('authorization') !== basic) return json({ error: 'invalid_client' }, 401);
    const given =
      form.get('grant_type') === 'authorization_code'
        ? form.get('redirect_uri') === this.returnTo && form.get('code')
        : form.get('refresh_token');
    if (!given || !this.#open.delete(given)) return json({ error: 'invalid_grant' }, 400);
    this.expire();
    this.#tokens += 1;
    const tokens = {
      access_token: `access-${String(this.#tokens)}`,
      refresh_token: `refresh-${String(this.#tokens)}`,
    };
    this.#open.add(tokens.access_token).add(tokens.refresh_token);
    return json({
      ...tokens,
      token_type: 'bearer',
      expires_in: this.seconds,
      x_refresh_token_expires_in: 8_726_400,
    });
  }

  #rows(entity: string): readonly Json[] {
    if (entity === 'CompanyInfo') return [this.company];
    if (entity === 'Account') return ACCOUNTS;
    if (entity === 'Class') return CLASSES;
    if (entity === 'Preferences') {
      return [
        {
          AccountingInfoPrefs: { ClassTrackingPerTxnLine: this.classes },
          CurrencyPrefs: { MultiCurrencyEnabled: false, HomeCurrency: { value: 'GBP' } },
        },
      ];
    }
    return this.kept[entity as Kept];
  }

  #query(query: string): Response {
    const [, entity = '', where, start, most] =
      /^select \* from (\w+)(?: where (.+))? startposition (\d+) maxresults (\d+)$/.exec(query) ??
      [];
    if (entity === '') return fault('4000', 'Error parsing query');
    const found = this.#rows(entity).filter((item) => where === undefined || meets(item, where));
    const from = Number(start) - 1;
    const page = found.slice(from, from + Number(most));
    return json({
      QueryResponse:
        page.length === 0
          ? {}
          : { [entity]: page, startPosition: from + 1, maxResults: page.length },
      time: '2026-12-29T12:00:00.000-08:00',
    });
  }

  #make(kind: Kept, sent: Json, requestId: string | null): Response {
    if (requestId === null || requestId.length > 50) return fault('2010', 'Bad request id');
    const before = this.#answered.get(requestId);
    if (before !== undefined) return json({ [kind]: before });
    const problem = this.#problemWith(kind, sent);
    if (problem !== undefined) return problem;
    this.#made += 1;
    const lines = (sent['Line'] ?? []) as Json[];
    const total = lines.reduce((sum, line) => sum + cents(line['Amount']), 0) / 100;
    const named = kind === 'Vendor' || kind === 'Customer' || kind === 'Item';
    const item: Json = {
      ...sent,
      Id: String(100 + this.#made),
      SyncToken: '0',
      ...(named ? {} : { TotalAmt: kind === 'JournalEntry' ? 0 : (sent['TotalAmt'] ?? total) }),
      ...(kind === 'Bill' || kind === 'Invoice' ? { Balance: total } : {}),
    };
    this.kept[kind].push(item);
    for (const line of lines) {
      for (const { TxnId, TxnType } of (line['LinkedTxn'] ?? []) as Json[]) {
        const against = this.get(TxnType as Kept, String(TxnId));
        if (against !== undefined) {
          against['Balance'] = (cents(against['Balance']) - cents(line['Amount'])) / 100;
        }
      }
    }
    this.#answered.set(requestId, item);
    return json({ [kind]: item, time: '2026-12-29T12:00:00.000-08:00' });
  }

  #problemWith(kind: Kept, sent: Json): Response | undefined {
    if (kind === 'Vendor' || kind === 'Customer') {
      const taken = [...this.kept.Vendor, ...this.kept.Customer].some(
        (one) => one['DisplayName'] === sent['DisplayName'],
      );
      return taken
        ? fault('6240', 'Duplicate Name Exists Error', 'The name supplied already exists.')
        : undefined;
    }
    const lines = (sent['Line'] ?? []) as Json[];
    const accounts = [
      ...lines.flatMap((line) => {
        const detail = line[String(line['DetailType'])] as Json | undefined;
        return detail?.['AccountRef'] === undefined ? [] : [valueOf(detail['AccountRef'])];
      }),
      ...['AccountRef', 'DepositToAccountRef', 'IncomeAccountRef'].flatMap((name) =>
        sent[name] === undefined ? [] : [valueOf(sent[name])],
      ),
    ];
    const unknown = accounts.find((id) => !ACCOUNTS.some((one) => one['Id'] === id));
    if (unknown !== undefined) {
      return fault(
        '2500',
        'Invalid Reference Id',
        `Invalid Reference Id : Accounts element id ${unknown} not found`,
      );
    }
    if (kind === 'Item') return undefined;
    if (typeof sent['DocNumber'] === 'string' && sent['DocNumber'].length > 21) {
      return fault('2050', 'String length is either shorter or longer than supported');
    }
    if (kind === 'JournalEntry' && sent['GlobalTaxCalculation'] !== undefined) {
      return fault(
        '5030',
        'Feature Not Supported Error',
        'Feature Not Supported Error : NOT_APPLICABLE',
      );
    }
    if (kind !== 'BillPayment' && kind !== 'Payment' && kind !== 'JournalEntry') {
      const british = this.company['Country'] !== 'US';
      if (british !== (sent['GlobalTaxCalculation'] === 'NotApplicable')) {
        return fault(
          '6000',
          'A business validation error has occurred',
          'Make sure all your transactions have a VAT rate before you save.',
        );
      }
    }
    // A line may be below nothing, but not the whole.
    if (kind !== 'BillPayment' && kind !== 'Payment' && kind !== 'JournalEntry') {
      if (lines.reduce((sum, line) => sum + cents(line['Amount']), 0) <= 0) {
        return fault('6000', 'Transaction amount must be greater than 0.');
      }
    }
    if (kind === 'JournalEntry') {
      const total = lines.reduce((sum, line) => {
        const { PostingType } = line['JournalEntryLineDetail'] as Json;
        return sum + cents(line['Amount']) * (PostingType === 'Debit' ? 1 : -1);
      }, 0);
      if (total !== 0) return fault('6000', 'The debits and credits do not add up.');
    }
    const parties = [
      ['Vendor', sent['VendorRef']],
      ['Vendor', sent['EntityRef']],
      ['Customer', sent['CustomerRef']],
    ] as const;
    for (const [entity, reference] of parties) {
      if (reference !== undefined && this.get(entity, valueOf(reference)) === undefined) {
        return fault('2500', 'Invalid Reference Id', `${entity} not found`);
      }
    }
    for (const line of lines) {
      for (const { TxnId, TxnType } of (line['LinkedTxn'] ?? []) as Json[]) {
        if (this.get(TxnType as Kept, String(TxnId)) === undefined) {
          return fault('610', 'Object Not Found');
        }
      }
    }
    return undefined;
  }
}

/** Whether a record meets the one condition of a query. */
function meets(item: Json, where: string): boolean {
  if (where === 'Active = true') return item['Active'] === true;
  const plain = (text: string) => text.replaceAll("\\'", "'");
  const equal = /^(\w+) = '((?:[^'\\]|\\')*)'$/.exec(where);
  if (equal !== null) return item[equal[1] ?? ''] === plain(equal[2] ?? '');
  const within = /^(\w+) in \((.+)\)$/.exec(where);
  return (
    within !== null && (within[2] ?? '').split(', ').includes(`'${String(item[within[1] ?? ''])}'`)
  );
}
