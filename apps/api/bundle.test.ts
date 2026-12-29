// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
// Beside the source, so the bundle finds the two packages it leaves in node_modules.
let out = '';

function run(args: readonly string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(TPS_|NODE_USE_ENV_PROXY$|(HTTPS?|ALL)_PROXY$)/i.test(name),
    ),
  );
  return spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 90_000 });
}

describe('the packed API', () => {
  beforeAll(() => {
    out = mkdtempSync(join(here, 'node_modules', '.bundle-'));
    const built = run([join(here, 'bundle.ts'), join(out, 'dist')]);
    expect(built.stderr).toBe('');
    expect(built.status).toBe(0);
  }, 100_000);

  afterAll(() => {
    if (out !== '') rmSync(out, { recursive: true });
  });

  it('starts, and reads its settings as the source does', () => {
    const packed = run([join(out, 'dist', 'main.js')]);
    const source = run([join(here, 'src', 'main.ts')]);

    expect(packed.status).toBe(1);
    expect(packed.stderr).toContain('Set TPS_API_HOST');
    expect(packed.stderr).toBe(source.stderr);
  }, 100_000);

  it('has beside it every file it reads from there', () => {
    const code = readFileSync(join(out, 'dist', 'main.js'), 'utf8');
    const beside = [...code.matchAll(/new URL\("([^"]+)", import\.meta\.url\)/g)];

    expect(beside.length).toBeGreaterThan(0);
    for (const [, name = ''] of beside) expect(existsSync(join(out, 'dist', name))).toBe(true);
  });

  it('does not check its routes again', () => {
    const code = readFileSync(join(out, 'dist', 'main.js'), 'utf8');

    expect(code).toMatch(/function uncheckedProblems\(route\) \{\s*return \[\];\s*\}/);
  });
});
