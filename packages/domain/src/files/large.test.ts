// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { checkRoute } from '../api/index.ts';
import { idSchema } from '../id.ts';
import {
  beginUploadBodySchema,
  largeUploadRoutes,
  partCount,
  partLength,
  uploadRefusalMessages,
  uploadRefusals,
} from './large.ts';
import { MAX_FILE_BYTES, MAX_LARGE_FILE_BYTES, UPLOAD_PART_BYTES } from './types.ts';

describe('the parts of a large file', () => {
  it.each([MAX_FILE_BYTES + 1, 2 * UPLOAD_PART_BYTES, MAX_LARGE_FILE_BYTES])(
    'add up to a file of %i bytes, none longer than one request may be',
    (bytes) => {
      const lengths = Array.from({ length: partCount(bytes) }, (_, index) =>
        partLength(bytes, index),
      );
      expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(bytes);
      expect(Math.min(...lengths)).toBeGreaterThan(0);
      expect(Math.max(...lengths)).toBeLessThanOrEqual(MAX_FILE_BYTES);
    },
  );
});

describe('beginning an upload', () => {
  it('is for files over 10 MiB and up to 100 MiB', () => {
    const takes = (bytes: number) =>
      beginUploadBodySchema.safeParse({ name: 'Film.pdf', bytes }).success;
    expect(takes(MAX_FILE_BYTES)).toBe(false);
    expect(takes(MAX_FILE_BYTES + 1)).toBe(true);
    expect(takes(MAX_LARGE_FILE_BYTES)).toBe(true);
    expect(takes(MAX_LARGE_FILE_BYTES + 1)).toBe(false);
  });
});

describe('largeUploadRoutes', () => {
  it('makes contracts the API accepts, whose part route ends where the proxy lets a file through', () => {
    const routes = largeUploadRoutes(
      {
        audience: 'console',
        module: 'platform',
        permission: 'platform.settings.manage',
        scope: 'tenant',
      },
      '/console/things/:thingId/uploads',
      { thingId: idSchema },
    );
    for (const contract of Object.values(routes)) {
      expect(checkRoute(contract), contract.path).toEqual([]);
    }
    expect(routes.sendPart.path).toMatch(/\/files$/);
  });
});

it('has words for every refusal', () => {
  for (const refusal of uploadRefusals) {
    expect(uploadRefusalMessages[refusal]).toMatch(/^[A-Z].*\.$/);
  }
});
