// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The daily register downloads (ADR 0009, ADR 0031). apps/api defines the
// platform queue `assure.register_refresh`, which runs once a day, and
// passes in a client pinned to each address's host and a way to open a
// transaction. As for the sanctions list, a file is downloaded and read
// before a transaction opens, is checked as a whole, and replaces the last
// good version in one transaction or not at all. When the files are the ones
// already loaded, it only records that they were checked.
//
// One register failing never stops the other: each is loaded in turn, and
// the job then ends with the code of the first that failed, so it is tried
// again and shows as failed. Trying again costs little, because a register
// that loaded has the same files and changes nothing. The files, their text
// and every charity in them stay out of errors and logs.

import { todayIn } from '@pixel-scientists/domain/platform';
import type { Env } from '@pixel-scientists/db';

import { MAX_BODY_BYTES, readBytes, readListUrl, type Fetcher } from '../screening/download.ts';
import type { IngestFailureCode, IngestJob, InTransaction } from '../screening/ingest.ts';
import { Refused } from './parse.ts';
import { checkRegister, type DownloadedRegister } from './register-file.ts';
import { currentRegister, loadRegister } from './register-store.ts';
import { isZip, onlyFile } from './unzip.ts';

/** Each register file's address. The former charities file is optional, and OSCR's alone. */
export interface RegisterUrls {
  readonly oscr?: URL | undefined;
  readonly oscrFormer?: URL | undefined;
  readonly ccni?: URL | undefined;
}

export const REGISTER_URLS = {
  oscr: 'TPS_OSCR_REGISTER_URL',
  oscrFormer: 'TPS_OSCR_FORMER_REGISTER_URL',
  ccni: 'TPS_CCNI_REGISTER_URL',
} as const satisfies Record<keyof RegisterUrls, string>;

/** The addresses this deployment sets. Anything but plain HTTPS, or former charities with no register, stops start-up. */
export function readRegisterUrls(env: Env): RegisterUrls {
  const urls = {
    oscr: readListUrl(env, REGISTER_URLS.oscr),
    oscrFormer: readListUrl(env, REGISTER_URLS.oscrFormer),
    ccni: readListUrl(env, REGISTER_URLS.ccni),
  };
  if (urls.oscrFormer !== undefined && urls.oscr === undefined) {
    throw new Error(`${REGISTER_URLS.oscrFormer} needs ${REGISTER_URLS.oscr} to be set as well.`);
  }
  return urls;
}

/** The charity regulators' files come as CSV, or a zip of one; a web page is refused before it is read. */
const ACCEPTS = {
  header: 'text/csv, application/zip;q=0.9, application/octet-stream;q=0.8',
  types:
    /^\s*(text\/csv|text\/plain|application\/(csv|octet-stream|vnd\.ms-excel|zip|x-zip|x-zip-compressed))\b/i,
};

export interface RegisterDependencies {
  readonly urls: RegisterUrls;
  /** The client pinned to an address's host. */
  readonly fetcherFor: (url: URL) => Fetcher;
  readonly fail: (code: IngestFailureCode) => Error;
  /** The fewest charities a whole register has; each register's own floor when left out. */
  readonly minimum?: number;
  readonly now?: () => Date;
}

/** Text in UTF-8, or in the Windows code page older exports still use. */
function decode(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const sha256 = async (parts: readonly Buffer[]): Promise<Buffer> =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new Uint8Array(Buffer.concat(parts))));

export function registerRefresh(deps: RegisterDependencies) {
  /** One file's text, with the hash of the text as published, so a zip packed again is no new version. */
  async function read(url: URL): Promise<{ body: string; hash: Buffer } | IngestFailureCode> {
    const bytes = await readBytes(deps.fetcherFor(url), url, undefined, ACCEPTS);
    if (typeof bytes === 'string') {
      return bytes === 'list_unavailable' ? 'internal' : 'precondition_failed';
    }
    try {
      const file = isZip(bytes) ? await onlyFile(bytes, MAX_BODY_BYTES) : bytes;
      return { body: decode(file), hash: await sha256([file]) };
    } catch (error) {
      if (error instanceof Refused) return 'precondition_failed';
      throw error;
    }
  }

  async function refresh(
    inTransaction: InTransaction,
    register: DownloadedRegister,
    url: URL,
    formerUrl: URL | undefined,
  ): Promise<IngestFailureCode | null> {
    const current = await read(url);
    if (typeof current === 'string') return current;
    const former = formerUrl === undefined ? null : await read(formerUrl);
    if (typeof former === 'string') return former;
    const hash = await sha256(former === null ? [current.hash] : [current.hash, former.hash]);

    let failure: IngestFailureCode | null = null;
    await inTransaction(async (tx) => {
      const live = await currentRegister(tx, register);
      if (live?.sha256.equals(hash) === true) {
        await loadRegister(tx, register, { publishedOn: null, sha256: hash, rows: [] });
        return;
      }
      const checked = checkRegister(
        register,
        { current: current.body, former: former?.body ?? null },
        live?.rowCount ?? null,
        deps.minimum,
      );
      if (!checked.ok) {
        failure = 'precondition_failed';
        return;
      }
      // Neither file says when it was made; both are written afresh each day.
      const publishedOn = todayIn('Europe/London', deps.now?.() ?? new Date());
      await loadRegister(tx, register, { publishedOn, sha256: hash, rows: checked.rows });
    });
    return failure;
  }

  return async (inTransaction: InTransaction, job: IngestJob): Promise<void> => {
    const keys =
      typeof job.data === 'object' && job.data !== null ? Object.keys(job.data) : ['invalid'];
    if (keys.some((key) => key !== 'slot')) throw deps.fail('invalid_payload');
    const { oscr, oscrFormer, ccni } = deps.urls;
    const failures = [
      oscr === undefined ? null : await refresh(inTransaction, 'oscr', oscr, oscrFormer),
      ccni === undefined ? null : await refresh(inTransaction, 'ccni', ccni, undefined),
    ].filter((failure) => failure !== null);
    // A register that could not be reached is worth another try, so it is the code to end with.
    if (failures.length > 0) {
      throw deps.fail(failures.includes('internal') ? 'internal' : 'precondition_failed');
    }
  };
}
