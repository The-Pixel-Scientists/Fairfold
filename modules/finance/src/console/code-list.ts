// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list of codes as a member types or pastes it, one to a line: the code,
// a comma and the name. Two columns copied from a spreadsheet read the same
// way, because a tab stands between them. A package that knows its accounts
// by name alone has lines with no code, and each is given one made from its
// name.

import { csvRecords } from '@pixel-scientists/domain/platform';

import type { FileCode } from '../contracts/index.ts';

/** The most lines worth reading. The API says how many it takes. */
const MAX_LINES = 20_000;

/** The code a name with none of its own goes by, which its list keeps to itself. */
export const codeFrom = (name: string): string =>
  name
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^A-Za-z0-9 ._:/#-]+/g, '-')
    .slice(0, 100)
    .trim();

const unquoted = (text: string): string => {
  const words = text.trim();
  return words.length > 1 && words.startsWith('"') && words.endsWith('"')
    ? words.slice(1, -1).replaceAll('""', '"').trim()
    : words;
};

/** The code and the name on a line, or the name alone where there is one part. */
function partsOf(line: string): [string, string | null] {
  const at = line.includes('\t') ? line.indexOf('\t') : line.search(/[,;]/);
  return at === -1
    ? [unquoted(line), null]
    : [unquoted(line.slice(0, at)), unquoted(line.slice(at + 1))];
}

export interface CodeList {
  readonly codes: FileCode[];
  /** The line each code was on, counting from 1. */
  readonly lines: number[];
}

/** The codes in a box of text. A line with nothing on it is passed over. */
export function readCodes(text: string): CodeList {
  const codes: FileCode[] = [];
  const lines: number[] = [];
  for (const [at, line] of text
    .split(/\r\n?|\n/)
    .slice(0, MAX_LINES)
    .entries()) {
    if (line.trim() === '') continue;
    const [first, second] = partsOf(line);
    const name = second ?? first;
    codes.push({ code: second === null ? codeFrom(name) : first, name });
    lines.push(at + 1);
  }
  return { codes, lines };
}

/** The same list as text, to change. */
export const writeCodes = (codes: readonly FileCode[]): string =>
  codes
    .map(({ code, name }) =>
      code === codeFrom(name) && !/[,;\t]/.test(name) ? name : `${code}, ${name}`,
    )
    .join('\n');

/** Headings packages give the two columns, squashed to letters and digits. */
const CODE_HEADINGS = new Set([
  'code',
  'accountcode',
  'accountno',
  'accountnumber',
  'acctno',
  'nc',
  'nominalcode',
  'nominalaccount',
  'accountreference',
  'number',
  'no',
  'departmentid',
  'departmentcode',
  'departmentnumber',
  'locationid',
  'id',
]);
const NAME_HEADINGS = new Set([
  'name',
  'accountname',
  'fullname',
  'nominalname',
  'title',
  'accounttitle',
  'description',
  'departmentname',
  'locationname',
  'account',
  'class',
]);

const squash = (text: string) => text.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

/** The rows of a file whose values are separated by commas, semicolons or tabs. */
function rowsOf(text: string): string[][] {
  const [first = ''] = text.split(/\r|\n/, 1);
  const times = (mark: string) => first.split(mark).length;
  const mark = ['\t', ';'].find((each) => times(each) > times(','));
  return mark === undefined
    ? csvRecords(text)
    : text.split(/\r\n?|\n/).map((line) => line.split(mark).map(unquoted));
}

/**
 * The codes in a file a package exported, as text for the box. Where the
 * first row names its columns the code and the name are found by their
 * headings, and otherwise they are the first two.
 */
export function codesFromFile(text: string): string {
  const rows = rowsOf(text).slice(0, MAX_LINES);
  const headings = (rows[0] ?? []).map(squash);
  const codeAt = headings.findIndex((heading) => CODE_HEADINGS.has(heading));
  const nameAt = headings.findIndex((heading) => NAME_HEADINGS.has(heading));
  const headed = codeAt !== -1 || nameAt !== -1;
  const [from, to] = headed ? [codeAt, nameAt] : [0, 1];
  const codes: FileCode[] = [];
  for (const row of headed ? rows.slice(1) : rows) {
    const cell = (at: number) => (row[at] ?? '').replaceAll(/\s+/g, ' ').trim();
    const [code, name] = [cell(from), cell(to)];
    if (code === '' && name === '') continue;
    codes.push({ code: code === '' ? codeFrom(name) : code, name: name === '' ? code : name });
  }
  return writeCodes(codes);
}

/** A file's words. One saved by an older Windows program is not in UTF-8. */
export async function wordsOf(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
