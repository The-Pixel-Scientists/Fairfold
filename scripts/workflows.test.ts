// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PORT_RANGE } from './dev-names.ts';

const folder = join(import.meta.dirname, '..', '.github', 'workflows');
const workflows = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name));

// GitHub runs a step with no shell as `bash -e`, without pipefail, so a
// failure before a pipe passes. `shell: bash` runs it with pipefail.
describe('the GitHub workflows', () => {
  it('are found', () => {
    expect(workflows).toContain('ci.yml');
  });

  it.each(workflows)('%s runs every step in bash with pipefail', (name) => {
    const text = readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n');
    expect(text).toMatch(/^defaults:\n {2}run:\n {4}shell: bash\n/m);
    const shells = text.match(/^\s+shell:.*$/gm)?.map((line) => line.trim());
    expect(new Set(shells)).toEqual(new Set(['shell: bash']));
  });

  // A job that serves on the development ports reserves them, so the kernel
  // never hands one to an outgoing connection (EADDRINUSE on a fresh runner).
  it('ci.yml reserves the whole development port range in each Linux job that binds it', () => {
    const text = readFileSync(join(folder, 'ci.yml'), 'utf8');
    const ranges = [...text.matchAll(/ip_local_reserved_ports=(\S+)/g)].map((match) => match[1]);
    expect(ranges).toEqual([PORT_RANGE, PORT_RANGE, PORT_RANGE, PORT_RANGE]);
  });
});
