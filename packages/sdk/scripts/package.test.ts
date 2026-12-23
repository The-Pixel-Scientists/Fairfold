// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The package as someone outside the repository gets it: it builds, runs as
// plain JavaScript, needs nothing else, and every TypeScript example in the
// two guides is right against the types it ships.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it } from 'vitest';

import manifest from '../package.json' with { type: 'json' };

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const TSC = at('../../../node_modules/typescript/bin/tsc');
const NAME = '@pixel-scientists/sdk';

const work = mkdtempSync(join(tmpdir(), 'fairfold-sdk-'));
const dist = join(work, 'node_modules', NAME, 'dist');

const node = (...args: string[]): string => {
  try {
    return execFileSync(process.execPath, args, { cwd: work, encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    // tsc says what is wrong on its standard output.
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    throw new Error(`${stdout}${stderr}`, { cause: error });
  }
};

beforeAll(() => {
  node(TSC, '--project', at('../tsconfig.build.json'), '--outDir', dist);
  writeFileSync(
    join(dist, '../package.json'),
    JSON.stringify({ ...manifest, ...manifest.publishConfig }),
  );
}, 60_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

it('runs as plain JavaScript', () => {
  const script = `import * as sdk from '${NAME}'; console.log(Object.keys(sdk).sort().join(' '))`;
  expect(node('--input-type=module', '--eval', script).trim()).toBe(
    'ApiError ConnectionError WebhookError createClient readWebhook',
  );
});

it('imports nothing but its own files', () => {
  expect(manifest).not.toHaveProperty('dependencies');
  const outside = readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(js|d\.ts)$/.test(file))
    .flatMap((file) => [...readFileSync(join(dist, file), 'utf8').matchAll(/from '([^']+)'/g)])
    .map(([, from]) => from)
    .filter((from) => !/^\.\.?\//.test(from ?? ''));
  expect(outside).toEqual([]);
});

it('does what the guides show', { timeout: 60_000 }, () => {
  const examples = ['../README.md', '../../../modules/connect/docs/receiving-webhooks.md']
    .flatMap((guide) => [...readFileSync(at(guide), 'utf8').matchAll(/```ts\n([\s\S]*?)```/g)])
    .map(([, code]) => code ?? '');
  const start = examples[0] ?? '';
  expect(start).toContain('const fairfold = createClient(');
  // Later examples use the client that the first one makes.
  const client = start.slice(0, start.indexOf('});') + 3);
  mkdirSync(join(work, 'examples'));
  for (const [index, example] of examples.entries()) {
    const code = index > 0 && example.includes('fairfold.') ? `${client}\n${example}` : example;
    writeFileSync(join(work, 'examples', `${String(index)}.ts`), code);
  }
  // An example would also pass if the types were lost on the way, so this one must not.
  writeFileSync(
    join(work, 'examples', 'wrong.ts'),
    `${client}\n// @ts-expect-error No client may call this.\nawait fairfold.get('/console/closed');`,
  );
  writeFileSync(
    join(work, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'es2024',
        module: 'nodenext',
        types: ['node'],
        typeRoots: [at('../../../node_modules/@types')],
      },
      include: ['examples'],
    }),
  );
  writeFileSync(join(work, 'package.json'), JSON.stringify({ type: 'module' }));
  expect(examples.length).toBeGreaterThan(8);
  expect(node(TSC, '--project', work)).toBe('');
});
