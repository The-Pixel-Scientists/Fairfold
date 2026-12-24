// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's stylesheet names the parts of a page by `data-part` (ADR 0046).
// Those names are a promise: every one listed is on something, and nothing
// carries a name that is not listed.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { portalParts } from '@pixel-scientists/domain/platform/settings';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../../..');

function namesIn(folder: string): string[] {
  return readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .flatMap((file) =>
      [
        ...readFileSync(join(root, folder, file), 'utf8').matchAll(
          /['"]?data-part['"]?[=:]\s*['"]([a-z-]+)['"]/g,
        ),
      ].map(([, name]) => name ?? ''),
    );
}

describe('the parts a funder’s stylesheet can name', () => {
  it('are each on something, and nothing has a name that is not listed', () => {
    const used = new Set([...namesIn('packages/ui/src'), ...namesIn('apps/portal/src')]);
    expect([...used].sort()).toEqual(Object.keys(portalParts).sort());
  });
});
