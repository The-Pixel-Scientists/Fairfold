// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files that let the Field App page be put on a phone's home screen and
// open without a signal (ADR 0080): its service worker, which must be served
// from the root to look after a page there, its web app manifest and its
// icons. They keep their own names in the build, so a phone finds the next
// release's worker at the same address.
//
// The manifest is one file for every organisation. It is asked for at
// /<organisation>/field/phone/app.json, and its addresses are relative to
// that, so the icon on the home screen opens the right organisation. The
// web server does the same in production (scripts/web-server.ts).

import { readdirSync, readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Connect, Plugin } from 'vite';

import { FIELD_MANIFEST_FILE, isFieldManifest } from '../../scripts/web-server.ts';

const FOLDER = join(import.meta.dirname, 'field-phone');

const types: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  json: 'application/json',
  png: 'image/png',
};

export function fieldPhoneFiles(): Plugin {
  const names = readdirSync(FOLDER);
  const serve = (
    request: Connect.IncomingMessage,
    response: ServerResponse,
    next: Connect.NextFunction,
  ) => {
    const path = (request.url ?? '').split('?')[0] ?? '';
    const name = isFieldManifest(path) ? FIELD_MANIFEST_FILE.slice(1) : path.slice(1);
    if (!names.includes(name)) {
      next();
      return;
    }
    response.setHeader('Content-Type', types[name.split('.').at(-1) ?? ''] ?? 'text/plain');
    response.setHeader('Cache-Control', 'no-cache');
    response.end(readFileSync(join(FOLDER, name)));
  };
  return {
    name: 'fairfold-field-phone',
    configureServer(server) {
      server.middlewares.use(serve);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve);
    },
    generateBundle() {
      for (const name of names) {
        this.emitFile({ type: 'asset', fileName: name, source: readFileSync(join(FOLDER, name)) });
      }
    },
  };
}
