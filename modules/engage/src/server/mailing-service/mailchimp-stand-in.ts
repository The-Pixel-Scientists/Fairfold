// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stand-in for Mailchimp, for the tests: the parts of its Marketing API
// the adapter calls, in memory, answering as Mailchimp's own published
// description of the API and its help pages say it does. It keeps the
// standing of everyone it is sent, refuses to subscribe again somebody who
// left or was deleted, and keeps every request, so a test can say what left
// Fairfold and what never did. No test calls Mailchimp.

type Json = Record<string, unknown>;

/** Joined as it runs, so that nothing here looks like a real key to a scanner. */
export const standInKey = ['0123456789abcdef'.repeat(2), 'us21'].join('-');
export const standInAudience = 'a1b2c3d4e5';

const ROOT = 'https://us21.api.mailchimp.com/3.0';

export interface StandInMember {
  email: string;
  status: string;
  merge: Json;
  tags: Set<string>;
  changed: Date;
  /** When they last unsubscribed, which a list of those who left goes by. */
  left: Date | null;
  /** The same, where a contact's own activity says it: only for one who left by a link in an email. */
  said: Date | null;
}

export interface StandInCall {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: Json | null;
}

const answer = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 || body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const problem = (status: number, title: string, headers?: Record<string, string>) =>
  answer(
    status,
    { type: 'https://mailchimp.com/developer/marketing/docs/errors/', title, status, detail: '' },
    headers,
  );

export class MailchimpStandIn {
  readonly calls: StandInCall[] = [];
  readonly members = new Map<string, StandInMember>();
  readonly forgotten = new Set<string>();
  /** Contacts, by address, that every change to is answered with this instead. */
  readonly refusing = new Map<string, { status: number; title: string }>();
  /** Answers given instead of the real ones, first come first served. */
  readonly faults: { status: number; title: string; headers?: Record<string, string> }[] = [];
  keyWorks = true;
  audienceThere = true;
  now = () => new Date();

  private readonly md5: (words: string) => string;

  constructor(md5: (words: string) => string) {
    this.md5 = md5;
  }

  private readonly hashOf = (email: string) => this.md5(email.toLowerCase());

  member(email: string): StandInMember | undefined {
    return this.members.get(this.hashOf(email));
  }

  /** Somebody who is there already, or whom the funder adds there. */
  add(email: string, status = 'subscribed', at = this.now()): StandInMember {
    const member: StandInMember = {
      email,
      status,
      merge: { FNAME: '', LNAME: '' },
      tags: new Set(),
      changed: at,
      left: status === 'unsubscribed' ? at : null,
      said: status === 'unsubscribed' ? at : null,
    };
    this.members.set(this.hashOf(email), member);
    return member;
  }

  /**
   * What a person, or somebody at the funder, does there. Mailchimp keeps no
   * time for an unsubscribe by `staff`, as a real account showed (#1033).
   */
  become(
    email: string,
    status: 'subscribed' | 'unsubscribed' | 'cleaned' | 'archived' | 'transactional',
    by: 'themselves' | 'staff' = 'themselves',
  ) {
    const member = this.member(email);
    if (member === undefined) throw new Error('There is no such member.');
    member.status = status;
    member.changed = this.now();
    if (status !== 'unsubscribed') return;
    member.left = member.changed;
    if (by === 'themselves') member.said = member.changed;
  }

  /** Every request that would have changed something there. */
  changes(): StandInCall[] {
    return this.calls.filter(({ method }) => method !== 'GET');
  }

  readonly fetch: typeof globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.href.startsWith(`${ROOT}/`)) throw new Error(`Nothing answers at ${url.host}.`);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : null;
    const path = url.pathname.slice('/3.0'.length);
    this.calls.push({ method, path, query: url.searchParams, body });
    const fault = this.faults.shift();
    if (fault !== undefined) {
      return Promise.resolve(problem(fault.status, fault.title, fault.headers));
    }
    const sent = new Headers(init?.headers).get('authorization') ?? '';
    const [, key] = Buffer.from(sent.replace('Basic ', ''), 'base64').toString().split(':');
    if (key !== standInKey || !this.keyWorks) {
      return Promise.resolve(problem(401, 'API Key Invalid'));
    }
    return Promise.resolve(this.answerTo(method, path, url.searchParams, body));
  };

  private answerTo(method: string, path: string, query: URLSearchParams, body: Json | null) {
    if (path === '/') return answer(200, { account_name: 'Northfield Trust' });
    const people = [...this.members.values()].filter(({ status }) => status === 'subscribed');
    const list = {
      id: standInAudience,
      name: 'Newsletter',
      stats: { member_count: people.length },
    };
    if (path === '/lists') return answer(200, { lists: this.audienceThere ? [list] : [] });
    const [, , listId, , hash, ...rest] = path.split('/');
    if (listId !== standInAudience || !this.audienceThere) {
      return problem(404, 'Resource Not Found');
    }
    if (path === `/lists/${listId}`) return answer(200, { id: listId });
    if (hash === undefined) return this.search(query);
    return this.one(method, hash, rest.join('/'), body);
  }

  private search(query: URLSearchParams) {
    const status = query.get('status') ?? '';
    const left = query.get('unsubscribed_since');
    if (left !== null && status !== 'unsubscribed') return problem(400, 'Invalid Resource');
    const since = new Date(left ?? query.get('since_last_changed') ?? 0);
    const offset = Number(query.get('offset') ?? 0);
    const count = Number(query.get('count') ?? 10);
    const members = [...this.members]
      .filter(
        ([, one]) =>
          one.status === status && (left === null ? one.changed : (one.left ?? since)) >= since,
      )
      .sort(([, a], [, b]) => a.changed.getTime() - b.changed.getTime())
      .slice(offset, offset + count)
      .map(([id, one]) => ({
        id,
        status: one.status,
        last_changed: one.changed.toISOString(),
      }));
    return answer(200, { members });
  }

  private one(method: string, hash: string, rest: string, body: Json | null) {
    const member = this.members.get(hash);
    for (const [email, { status, title }] of this.refusing) {
      if (method !== 'GET' && this.hashOf(email) === hash) return problem(status, title);
    }
    if (method === 'PUT' && rest === '') {
      const email = String(body?.['email_address']);
      if (this.hashOf(email) !== hash) return problem(400, 'Invalid Resource');
      if (this.forgotten.has(hash)) return problem(400, 'Forgotten Email Not Subscribed');
      if (member === undefined) this.add(email, String(body?.['status_if_new']));
      else if (body?.['status'] === 'subscribed' && member.status !== 'subscribed') {
        return problem(400, 'Member In Compliance State');
      }
      const kept = this.members.get(hash);
      Object.assign(kept?.merge ?? {}, body?.['merge_fields']);
      return answer(200, { id: hash, status: kept?.status });
    }
    if (member === undefined) return problem(404, 'Resource Not Found');
    if (method === 'GET' && rest === '') {
      return answer(200, {
        status: member.status,
        merge_fields: member.merge,
        tags: [...member.tags].map((name) => ({ name })),
        last_changed: member.changed.toISOString(),
      });
    }
    if (method === 'GET' && rest === 'activity-feed') {
      return answer(200, {
        activity: member.said === null ? [] : [{ created_at_timestamp: member.said.toISOString() }],
      });
    }
    member.changed = this.now();
    if (method === 'PATCH' && rest === '') {
      const status = body?.['status'];
      if (status === 'subscribed' && member.status !== 'subscribed') {
        return problem(400, 'Member In Compliance State');
      }
      if (typeof status === 'string') member.status = status;
      if (status === 'unsubscribed') member.left = member.changed;
      Object.assign(member.merge, body?.['merge_fields']);
      return answer(200, { id: hash, status: member.status });
    }
    if (method === 'POST' && rest === 'tags') {
      for (const { name, status } of (body?.['tags'] ?? []) as { name: string; status: string }[]) {
        if (status === 'active') member.tags.add(name);
        else member.tags.delete(name);
      }
      return answer(204);
    }
    if (method === 'DELETE' && rest === '') {
      member.status = 'archived';
      return answer(204);
    }
    if (method === 'POST' && rest === 'actions/delete-permanent') {
      this.members.delete(hash);
      this.forgotten.add(hash);
      return answer(204);
    }
    return problem(405, 'Method Not Allowed');
  }
}
