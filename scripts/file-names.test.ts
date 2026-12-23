// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, it } from 'vitest';

// Windows and macOS read Photos and photos as one name. Two files told apart
// only by their capitals overwrite each other there, and so does what the
// type check writes for Photos.tsx and photos.ts, which Linux never notices.
it('no two files have names that differ only by their capitals or by .ts and .tsx', () => {
  const files = execFileSync('git', ['ls-files', '-z'], {
    cwd: join(import.meta.dirname, '..'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file !== '');
  expect(files).toContain('scripts/file-names.test.ts');

  const same = Map.groupBy(files, (file) => file.toLowerCase().replace(/\.tsx?$/, '.ts'));
  expect([...same.values()].filter((names) => names.length > 1)).toEqual([]);
});
