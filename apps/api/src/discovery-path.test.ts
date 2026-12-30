// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { ownPath } from './discovery-path.ts';

describe('ownPath', () => {
  it("gives the API's path for each document an agent asks for, with its query", () => {
    for (const document of [
      'oauth-authorization-server',
      'openid-configuration',
      'oauth-protected-resource',
    ]) {
      const asked = `/.well-known/${document}/api/mcp/the-den`;
      expect(ownPath(asked)).toBe(`/api/mcp/the-den/.well-known/${document}`);
      expect(ownPath(`${asked}?a=b`)).toBe(`/api/mcp/the-den/.well-known/${document}?a=b`);
    }
  });

  it('leaves every other address as it is', () => {
    for (const url of [
      '/',
      '/api/console/session?x=/.well-known/openid-configuration/api/mcp/northfield',
      '/api/mcp/northfield/.well-known/openid-configuration',
      '/.well-known/openid-configuration',
      '/.well-known/openid-configuration/api/mcp/northfield/',
      '/.well-known/openid-configuration/api/mcp/northfield/../../console/session',
      '/.well-known/openid-configuration/api/mcp/-den',
      '/.well-known/openid-configuration/api/mcp/Northfield',
      '/.well-known/jwks.json/api/mcp/northfield',
      '/x/.well-known/openid-configuration/api/mcp/northfield',
    ]) {
      expect(ownPath(url), url).toBe(url);
    }
  });
});
