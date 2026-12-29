// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For the console's and the portal's builds: checks every route contract that
// goes into the app while it is built, so that the browser need not (ADR 0101).
//
// defineRoute() refuses a contract that breaks a rule when its module loads,
// which from source is right. In a browser it was about half of the work
// before a page could show, done again on each page load, for an answer that
// never changes for the same build (#525). So the build loads each module
// that defines a route from source first, and stops if one is refused. The
// app it writes says its routes are checked (ROUTES_CHECKED).
//
// Only a build does this. The development server and the tests run the source,
// where every contract is still checked as it loads.

import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** What the plugin uses of Vite's, which is not installed where the scripts are. */
interface RoutesChecked {
  name: string;
  apply: 'build';
  load: (id: string) => Promise<{ code: string; moduleType: 'js' } | null>;
  transform: (code: string, id: string) => null;
  buildEnd: (error?: Error) => Promise<void>;
}

const flag = resolve(import.meta.dirname, '../packages/domain/src/api/routes-checked.ts');

const NOT_CHECKED = 'export const ROUTES_CHECKED: boolean = false;';

/** Where defineRoute() itself is, which defines no route. */
const definition = resolve(import.meta.dirname, '../packages/domain/src/api/route.ts');

/** The file a module came from: Vite writes `/` on every system, and may add a query. */
const fileOf = (id: string): string => resolve(id.split('?', 1)[0] ?? id);

export function routesChecked(): RoutesChecked {
  const contracts = new Set<string>();
  let marked = false;
  return {
    name: 'fairfold-routes-checked',
    apply: 'build',
    async load(id) {
      if (fileOf(id) !== flag) return null;
      const source = await readFile(flag, 'utf8');
      if (!source.includes(NOT_CHECKED)) throw new Error(`${flag} does not say what it should.`);
      marked = true;
      return { code: 'export const ROUTES_CHECKED = true;', moduleType: 'js' };
    },
    transform(code, id) {
      const file = fileOf(id);
      if (
        file !== definition &&
        !file.split(sep).includes('node_modules') &&
        /\bdefineRoute\b/.test(code)
      ) {
        contracts.add(file);
      }
      return null;
    },
    async buildEnd(error) {
      if (error !== undefined) return;
      if (!marked) throw new Error(`The build does not hold ${flag}.`);
      if (contracts.size === 0) throw new Error('The build holds no route contract to check.');
      // Loading one from source checks it, and throws if it breaks a rule.
      for (const file of contracts) await import(pathToFileURL(file).href);
    },
  };
}
