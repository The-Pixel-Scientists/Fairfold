// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Packs the API into a few JavaScript files, for its image (ADR 0101):
//
//   node apps/api/bundle.ts [output folder, apps/api/dist by default]
//
// From source the API starts by reading about 3,600 files, stripping the
// types from half of them, and checking every route contract. This does that
// work once, when the image is built. What it writes behaves as the source
// does, so `node apps/api/src/main.ts` still works, and is what development
// and the tests run.
//
// The route contracts are checked here: every module the API loads is loaded
// from source first, where defineRoute() refuses a contract that breaks a
// rule. Only then does ROUTES_CHECKED become true in the packed copy.
//
// Two packages stay outside, in node_modules, because each reads data files
// beside its own code. So must any other that does.

import { existsSync } from 'node:fs';
import { cp, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { rolldown, type Plugin } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, 'src', 'main.ts');
const installRules = join(here, 'src', 'outbound', 'install.ts');
const routesChecked = resolve(here, '../../packages/domain/src/api/routes-checked.ts');

/** Read data files beside their own code, so they are left where those are. */
const OUTSIDE = ['css-tree', 'pdfkit'];

const NOT_CHECKED = 'export const ROUTES_CHECKED: boolean = false;';

/** `new URL('fonts/a.ttf', import.meta.url)`: a file the source reads from beside itself. */
const BESIDE = /new URL\(\s*(['"])([^'"]+)\1,\s*import\.meta\.url\s*,?\s*\)/g;

const ours = (id: string): boolean => !id.split(sep).includes('node_modules');

/** Loads what main.ts imports, but for itself and the outbound rules, which act on the whole process. */
async function checkRoutes(): Promise<void> {
  const source = await readFile(main, 'utf8');
  const imported = [...source.matchAll(/ from '(\.[^']+)';/g)].map(([, path = '']) => path);
  if (imported.length === 0) throw new Error('apps/api/src/main.ts imports nothing.');
  for (const path of imported) await import(pathToFileURL(resolve(dirname(main), path)).href);
}

/** The files the source reads from beside itself, by the name they are given beside the bundle. */
function filesBeside(found: Map<string, string>): Plugin {
  return {
    name: 'files-beside',
    transform(code, id) {
      if (!ours(id) || !code.includes('import.meta.url')) return null;
      return code.replace(BESIDE, (_all, _quote: string, path: string) => {
        const file = resolve(dirname(id), path);
        const name = basename(file);
        if (!existsSync(file)) throw new Error(`${relative(here, id)} names ${path}, not a file.`);
        if ((found.get(name) ?? file) !== file) throw new Error(`Two files are called ${name}.`);
        found.set(name, file);
        return `new URL('./${name}', import.meta.url)`;
      });
    },
  };
}

/** Says in the packed copy that its routes are checked, and in `loaded` which files went in. */
function markRoutesChecked(loaded: Set<string>): Plugin {
  return {
    name: 'routes-checked',
    async load(id) {
      loaded.add(id);
      if (id !== routesChecked) return null;
      const source = await readFile(id, 'utf8');
      if (!source.includes(NOT_CHECKED)) throw new Error(`${id} does not say what it should.`);
      return { code: 'export const ROUTES_CHECKED = true;', moduleType: 'js' };
    },
  };
}

/** Packs main.ts into `out`, replacing what is there. */
export async function bundleApi(out: string): Promise<void> {
  await checkRoutes();
  const beside = new Map<string, string>();
  const loaded = new Set<string>();
  const bundle = await rolldown({
    input: { main },
    platform: 'node',
    // Its `paths` point two packages at their types alone.
    tsconfig: false,
    external: OUTSIDE,
    plugins: [markRoutesChecked(loaded), filesBeside(beside)],
    onLog(level, log, report) {
      // A warning in our own code, or an import nothing answers, is a broken build.
      if (level === 'warn' && (log.code === 'UNRESOLVED_IMPORT' || ours(log.id ?? ''))) {
        throw new Error(log.message);
      }
      if (level !== 'warn') report(level, log);
    },
  });
  await rm(out, { recursive: true, force: true });
  await bundle.write({ dir: out, format: 'esm', entryFileNames: '[name].js' });
  await bundle.close();
  for (const needed of [installRules, routesChecked]) {
    if (!loaded.has(needed)) throw new Error(`The bundle does not hold ${needed}.`);
  }
  for (const [name, file] of beside) await cp(file, join(out, name));
}

if (import.meta.main) await bundleApi(resolve(process.argv[2] ?? join(here, 'dist')));
