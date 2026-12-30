// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The starter dashboards for the BI service (ADR 0039) name the warehouse
// model and the data contracts they were checked against, and the import
// refuses any other. A change to either that leaves the dashboards behind
// fails here (#956). Their SQL runs in infra/bi/test.sh.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { warehouseModelVersion } from '../packages/domain/src/warehouse/index.ts';

const run = promisify(execFile);
const tools = join(import.meta.dirname, '..', 'infra', 'bi', 'tools.ts');
const TENANT = '11111111-1111-4111-8111-111111111111';

describe('the starter dashboards for the BI service', { timeout: 60_000 }, () => {
  it('target the warehouse model and data contracts as they are now', async () => {
    // It says what is behind on standard error, and then fails.
    await expect(run(process.execPath, [tools, 'contract'])).resolves.toMatchObject({ stderr: '' });
  });

  it('are tested against a snapshot with every table in the model', async () => {
    const { stdout } = await run(process.execPath, [tools, 'snapshot', TENANT, '3'], {
      maxBuffer: 16 * 1024 * 1024,
    });
    expect(stdout).toContain(`-- Model version: ${String(warehouseModelVersion)}\n`);
    expect(stdout).toContain('Synthetic organisation 3');
    expect(stdout.trimEnd().endsWith('COMMIT;')).toBe(true);
  });

  it('come in an image that installs only packages with a hash to check', () => {
    const file = join(import.meta.dirname, '..', 'infra', 'bi', 'requirements.txt');
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));
    const packages = lines.filter((line) => !line.startsWith(' '));
    const hashes = lines.filter((line) => line.startsWith(' '));
    expect(packages.length).toBeGreaterThan(0);
    for (const line of packages) expect(line).toMatch(/^[\w-]+==[\d.]+ \\$/);
    for (const line of hashes) expect(line).toMatch(/^ {4}--hash=sha256:[0-9a-f]{64}( \\)?$/);
  });
});
