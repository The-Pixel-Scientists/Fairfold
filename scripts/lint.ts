// SPDX-License-Identifier: AGPL-3.0-or-later
//
// `pnpm lint`: ESLint over the whole repository, a part at a time.
//
//   node scripts/lint.ts [ESLint options, such as --fix...]
//
// The typed rules hold the types of every file they have read, and one
// process for everything ran out of memory at 12 GB. Each part here is a
// process of its own, and its memory goes back when it ends.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { repositoryRoot } from './dev-names.ts';

/** Folders big enough to share out. Everything else is linted together, as the last part. */
const SHARED_OUT = ['apps', 'packages', 'modules'];
/** The most files in a part, unless one folder alone has more. */
const PART_FILES = 600;
/** The most memory one part may take, in megabytes. Two run at once, on a runner with 16 GB. */
const PART_MEMORY = 7168;
const AT_ONCE = 2;

const LINTED = /\.[cm]?[jt]sx?$/;
const NOT_OURS = new Set(['node_modules', 'dist', 'coverage']);

export interface Folder {
  /** From the root of the repository, such as `modules/grants`. */
  readonly path: string;
  readonly files: number;
}

/**
 * What ESLint is asked to lint in each part: neighbouring folders up to
 * `PART_FILES`, then the whole repository without them. So a folder this
 * script does not know of is linted in the last part, never missed.
 */
export function lintParts(folders: readonly Folder[]): string[][] {
  const parts: { paths: string[]; files: number }[] = [];
  const taken = folders.filter(({ files }) => files > 0);
  for (const { path, files } of taken) {
    const last = parts.at(-1);
    if (last === undefined || last.files + files > PART_FILES) parts.push({ paths: [path], files });
    else {
      last.paths.push(path);
      last.files += files;
    }
  }
  const rest = taken.flatMap(({ path }) => ['--ignore-pattern', `${path}/`]);
  return [...parts.map(({ paths }) => paths), ['.', ...rest]];
}

function countFiles(folder: string): number {
  return readdirSync(folder, { withFileTypes: true }).reduce((total, entry) => {
    if (entry.isDirectory()) {
      const inside = NOT_OURS.has(entry.name) ? 0 : countFiles(join(folder, entry.name));
      return total + inside;
    }
    return total + (LINTED.test(entry.name) ? 1 : 0);
  }, 0);
}

function foldersToShareOut(): Folder[] {
  return SHARED_OUT.filter((parent) => existsSync(join(repositoryRoot, parent))).flatMap((parent) =>
    readdirSync(join(repositoryRoot, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => ({
        path: `${parent}/${name}`,
        files: countFiles(join(repositoryRoot, parent, name)),
      })),
  );
}

/** Whether ESLint found nothing wrong. It prints what it finds itself. */
function lint(part: readonly string[], options: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        `--max-old-space-size=${String(PART_MEMORY)}`,
        'node_modules/eslint/bin/eslint.js',
        '--max-warnings',
        '0',
        ...options,
        ...part,
      ],
      { cwd: repositoryRoot, stdio: 'inherit' },
    );
    child.on('error', () => {
      resolve(false);
    });
    child.on('exit', (code) => {
      if (code !== 0) {
        const folders =
          part[0] === '.' ? 'everything outside the shared-out folders' : part.join(' ');
        console.error(`ESLint stopped with ${String(code)} on ${folders}.`);
      }
      resolve(code === 0);
    });
  });
}

if (import.meta.main) {
  const options = process.argv.slice(2);
  const waiting = lintParts(foldersToShareOut());
  const clean: boolean[] = [];
  const work = async () => {
    for (let part = waiting.shift(); part !== undefined; part = waiting.shift()) {
      clean.push(await lint(part, options));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  process.exitCode = clean.every(Boolean) ? 0 : 1;
}
