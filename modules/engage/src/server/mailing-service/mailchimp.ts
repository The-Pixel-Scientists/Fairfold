// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailchimp, through version 3.0 of its Marketing API (ADR 0131). Requests
// are written from Mailchimp's own published description of the API. The
// key carries the data centre its account is in, which becomes the host
// called, so a key of any other shape is refused before a call is made.
//
// Mailchimp counts everyone in an audience by a standing. Adding sends only
// `status_if_new`, which it ignores for an address it already has, so
// nothing here can put back somebody who unsubscribed.

import { MAILCHIMP_KEY } from '../../contracts/index.ts';
import {
  accountSchema,
  feedSchema,
  listsSchema,
  memberSchema,
  membersSchema,
  problemSchema,
  type Answers,
} from '../../contracts/mailchimp.ts';
import {
  ServiceFailure,
  type AudienceClient,
  type Change,
  type Contact,
  type ServiceClient,
  type Standing,
} from './client.ts';

const TIMEOUT_MS = 10_000;
const PAGE = 1000;
/** Pages of people who left that one run reads; the next run carries on from there. */
const MOST_PAGES = 5;

const standings: Readonly<Record<string, Standing>> = {
  subscribed: 'subscribed',
  unsubscribed: 'unsubscribed',
  cleaned: 'bounced',
  pending: 'unconfirmed',
  archived: 'archived',
};

/** What Mailchimp calls each standing somebody can leave to. */
const LEFT = ['unsubscribed', 'cleaned', 'archived'] as const;

const timeOf = (words: string | null | undefined): Date | null => {
  const time = new Date(words ?? '');
  return Number.isNaN(time.getTime()) ? null : time;
};

const wordsOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Words from the service with nothing hidden in them, as long as the database keeps. */
const plain = (words: string): string =>
  Array.from(words.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\s]+/gu, ' ').trim())
    .slice(0, 200)
    .join('')
    .trim();

export function mailchimpClient({
  key,
  fetch,
  md5,
  now = () => new Date(),
}: {
  key: string;
  /** Mailchimp names a contact by the MD5 of their address, in hexadecimal. */
  md5: (words: string) => string;
  fetch: typeof globalThis.fetch;
  now?: () => Date;
}): ServiceClient {
  if (!MAILCHIMP_KEY.test(key)) throw ServiceFailure.stops('key_refused');
  const root = `https://${key.slice(key.indexOf('-') + 1)}.api.mailchimp.com/3.0`;
  const authorization = `Basic ${Buffer.from(`fairfold:${key}`).toString('base64')}`;

  /** Calls out. Answers null for something that is not there. */
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    let answer: unknown;
    try {
      response = await fetch(`${root}${path}`, {
        method,
        headers: {
          authorization,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await response.text();
      answer = text === '' ? {} : JSON.parse(text);
    } catch {
      throw ServiceFailure.later();
    }
    if (response.ok) return answer;
    if (response.status === 404) return null;
    if (response.status === 401) throw ServiceFailure.stops('key_refused');
    if (response.status === 403) throw ServiceFailure.stops('not_allowed');
    if (response.status === 429) {
      const wait = Number(response.headers.get('retry-after'));
      throw ServiceFailure.later(Number.isFinite(wait) && wait > 0 ? wait : 30);
    }
    if (response.status >= 500 || response.status === 408) throw ServiceFailure.later();
    // Mailchimp's title is one of a fixed list. Its detail can repeat the address, so it is not read.
    const title = problemSchema.safeParse(answer).data?.title ?? '';
    throw ServiceFailure.refused(
      /compliance/i.test(title)
        ? 'left_before'
        : /forgotten/i.test(title)
          ? 'deleted_before'
          : 'not_taken',
    );
  }

  /** An answer in the shape its description gives, or a failure to try again after. */
  const read = <T>(schema: Answers<T>, answer: unknown): T => {
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw ServiceFailure.later();
    return parsed.data;
  };

  const mergeFields = ({ firstName, lastName }: Contact) => ({
    ...(firstName === null ? {} : { FNAME: firstName }),
    ...(lastName === null ? {} : { LNAME: lastName }),
  });

  function audience(audienceId: string): AudienceClient {
    const list = `/lists/${encodeURIComponent(audienceId)}`;
    const member = (externalId: string) => `${list}/members/${encodeURIComponent(externalId)}`;

    /** Somebody not there is not an error; an audience not there is. */
    async function missing(): Promise<null> {
      if ((await call('GET', `${list}?fields=id`)) === null) {
        throw ServiceFailure.stops('audience_gone');
      }
      return null;
    }

    /** When they unsubscribed. `last_changed` moves with any change to them, so it is only the fallback. */
    async function leftAt(externalId: string, changed: Date | null): Promise<Date | null> {
      const answer = await call(
        'GET',
        `${member(externalId)}/activity-feed?activity_filters=unsub&count=100&fields=activity.created_at_timestamp`,
      );
      const times = (feedSchema.safeParse(answer).data?.activity ?? []).flatMap(
        ({ created_at_timestamp: at }) => timeOf(at)?.getTime() ?? [],
      );
      return times.length === 0 ? changed : new Date(Math.max(...times));
    }

    return {
      async find(externalId) {
        const answer = await call(
          'GET',
          `${member(externalId)}?fields=status,merge_fields,tags.name,last_changed`,
        );
        if (answer === null) return missing();
        const found = read(memberSchema, answer);
        const standing = standings[found.status];
        // A customer of the account's shop, whom nobody has subscribed to anything.
        if (standing === undefined) return null;
        const changed = timeOf(found.last_changed);
        return {
          standing,
          firstName: wordsOf(found.merge_fields?.['FNAME']),
          lastName: wordsOf(found.merge_fields?.['LNAME']),
          tags: (found.tags ?? []).map(({ name }) => name),
          leftAt: standing === 'unsubscribed' ? await leftAt(externalId, changed) : null,
        };
      },
      async add(externalId, contact) {
        const answer = await call('PUT', `${member(externalId)}?skip_merge_validation=true`, {
          email_address: contact.email,
          status_if_new: 'subscribed',
          merge_fields: mergeFields(contact),
        });
        if (answer === null) throw ServiceFailure.stops('audience_gone');
      },
      async rename(externalId, contact) {
        await call('PATCH', `${member(externalId)}?skip_merge_validation=true`, {
          merge_fields: mergeFields(contact),
        });
      },
      async tag(externalId, { on, off }) {
        await call('POST', `${member(externalId)}/tags`, {
          tags: [
            ...on.map((name) => ({ name, status: 'active' })),
            ...off.map((name) => ({ name, status: 'inactive' })),
          ],
          // Fairfold keeping its tags right is nothing the funder's automations should act on.
          is_syncing: true,
        });
      },
      async unsubscribe(externalId) {
        await call('PATCH', `${member(externalId)}?skip_merge_validation=true`, {
          status: 'unsubscribed',
        });
      },
      async archive(externalId) {
        await call('DELETE', member(externalId));
      },
      async erase(externalId) {
        await call('POST', `${member(externalId)}/actions/delete-permanent`);
      },
      async changedSince(since) {
        const started = now();
        const changes: Change[] = [];
        let to = started;
        for (const status of LEFT) {
          for (let page = 0; ; page += 1) {
            const query = new URLSearchParams({
              status,
              [status === 'unsubscribed' ? 'unsubscribed_since' : 'since_last_changed']:
                since.toISOString(),
              sort_field: 'last_changed',
              sort_dir: 'ASC',
              count: String(PAGE),
              offset: String(page * PAGE),
              fields: 'members.id,members.status,members.last_changed',
            });
            const answer = await call('GET', `${list}/members?${query.toString()}`);
            if (answer === null) throw ServiceFailure.stops('audience_gone');
            const { members } = read(membersSchema, answer);
            for (const { id, last_changed: changed } of members) {
              changes.push({
                externalId: id,
                standing: standings[status] as Change['standing'],
                at: timeOf(changed),
              });
            }
            if (members.length < PAGE) break;
            if (page + 1 === MOST_PAGES) {
              const last = timeOf(members.at(-1)?.last_changed) ?? since;
              if (last < to) to = last;
              break;
            }
          }
        }
        return { changes, to };
      },
    };
  }

  return {
    async account() {
      const answer = await call('GET', '/?fields=account_name');
      return { name: plain(read(accountSchema, answer).account_name) };
    },
    async audiences() {
      const answer = await call(
        'GET',
        `/lists?count=${String(PAGE)}&fields=lists.id,lists.name,lists.stats.member_count`,
      );
      return read(listsSchema, answer).lists.map(({ id, name, stats }) => ({
        id,
        name: plain(name) || id,
        people: Math.max(0, Math.trunc(stats?.member_count ?? 0)),
      }));
    },
    idOf: (email) => md5(email.trim().toLowerCase()),
    audience,
  };
}
