// SPDX-License-Identifier: AGPL-3.0-or-later
//
// End-to-end and accessibility tests (ADRs 0001 and 0006). Specs live in
// apps/console/e2e and apps/portal/e2e, and import `test` and `expect` from
// scripts/e2e/fixtures.ts, which fails a test on any Content Security Policy
// violation. Axe checks carry the @a11y tag: `pnpm test:a11y` runs only
// those, `pnpm test:e2e` runs everything, and `pnpm test:e2e -- console`
// runs one app's specs.
//
// `pnpm test:e2e` runs each spec against two builds of each app:
//   console, portal                        the Vite dev servers;
//   console-production, portal-production  production builds, served by
//                                          scripts/web-server.ts as the release
//                                          images serve them, under the policy.
// The @a11y specs also run on the production builds in Firefox and WebKit,
// unless TPS_E2E_CHROMIUM_ONLY=1, which CI sets on draft pull requests.
// Tests tagged @gallery use the development-only component gallery, which
// production builds leave out: console-gallery runs them, under the policy,
// against a build made with NODE_ENV=development. The csp-console and
// csp-portal projects check each app's headers and nonce, the fixture
// itself, and that the build has no development-only pages. In CI a test
// that passes only on a retry fails the run, so a violation that comes and
// goes is not missed.
//
// Untagged specs stub the API. Specs tagged @api need the real one, with
// Mailpit, so they run only against the stack: `pnpm stack`, then
// `pnpm test:stack`, which runs every spec there and starts no servers. The
// journey project runs the specs in the root e2e/ folder, which work through
// both apps; they read the portal's address, Mailpit's and the seed password
// file from TPS_E2E_PORTAL_URL, TPS_MAILPIT_URL and
// TPS_SEED_PASSWORD_FILE. The proxy project checks the reverse proxy's
// controls with raw requests (infra/proxy).
//
// Every server uses this worktree's ports (scripts/dev-names.ts), and apps
// are opened as console.localhost and portal.localhost (ADR 0005). Their
// /api/ goes to this worktree's `pnpm dev` API, if it is running. The stack
// serves both over HTTPS through its proxy, with a certificate of its own:
// Chromium trusts that certificate's key alone, and no other check is off.
//
// TPS_E2E_BROWSER=firefox or webkit runs the stack's projects in that
// browser instead (CI runs every journey in all three). Neither can be told
// to trust one key, so there they skip the certificate check, which only
// ever meets the stack's own certificate on this machine.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { defineConfig, devices, type Project } from '@playwright/test';

import { currentDevNames } from './scripts/dev-names.ts';
import { publicKeyHash, STACK_CERTIFICATE } from './scripts/stack.ts';

const { ports, stackProject } = currentDevNames();
const ci = Boolean(process.env['CI']);
const stack = process.env['TPS_E2E_STACK'] === '1';
const chromiumOnly = process.env['TPS_E2E_CHROMIUM_ONLY'] === '1';
const stackBrowsers = {
  chromium: 'Desktop Chrome',
  firefox: 'Desktop Firefox',
  webkit: 'Desktop Safari',
} as const;
const stackBrowser = (process.env['TPS_E2E_BROWSER'] ?? 'chromium') as keyof typeof stackBrowsers;
if (!Object.hasOwn(stackBrowsers, stackBrowser)) {
  throw new Error(`TPS_E2E_BROWSER must be one of ${Object.keys(stackBrowsers).join(', ')}.`);
}
const apiOrigin = `http://127.0.0.1:${String(ports.api)}`;

type App = 'console' | 'portal';

/** Where console-gallery's build goes, out of the way of the production build in dist. */
const GALLERY_BUILD = '../../node_modules/.cache/tps/console-gallery';

function viteServer(app: App, port: number) {
  return {
    // Node 26 can abort while it measures a large response ("Lazy deopt after a
    // fast API call"), which took the portal's server down with every test
    // after it. The flag turns off the shortcut at fault, and NODE_OPTIONS
    // does not take it.
    command: `node --no-turbo-fast-api-calls node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${String(port)} --strictPort`,
    cwd: `apps/${app}`,
    env: { TPS_API_ORIGIN: apiOrigin },
    // Vite serves its client script even before the app has a page.
    url: `http://127.0.0.1:${String(port)}/@vite/client`,
    reuseExistingServer: !ci,
    timeout: 60_000,
  };
}

/** Build an app, then serve the build as the release image does. */
function buildServer(app: App, port: number, outDir: string, nodeEnv: string) {
  return {
    command:
      `pnpm exec vite build --outDir ${outDir} --emptyOutDir && ` +
      `node ../../scripts/web-server.ts --root ${outDir} --port ${String(port)} --api ${apiOrigin}`,
    cwd: `apps/${app}`,
    env: { NODE_ENV: nodeEnv },
    url: `http://127.0.0.1:${String(port)}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  };
}

const scheme = stack ? 'https' : 'http';
const appURL = (app: App, port: number): string => `${scheme}://${app}.localhost:${String(port)}`;

/**
 * Chromium's flag that trusts the stack's certificate, by its key, and
 * nothing else. Firefox and WebKit have no such flag, so on the stack they
 * skip the certificate check (see the note at the top).
 */
function trustStack(): Project['use'] {
  if (!stack) return {};
  if (stackBrowser !== 'chromium') {
    return {
      ignoreHTTPSErrors: true,
      ...(stackBrowser === 'firefox' ? noFormHistory : {}),
    };
  }
  return {
    launchOptions: {
      args: [
        `--ignore-certificate-errors-spki-list=${publicKeyHash(readFileSync(STACK_CERTIFICATE, 'utf8'))}`,
      ],
    },
  };
}

function project(name: string, app: App, port: number, options: Project = {}): Project {
  const device = stack ? stackBrowsers[stackBrowser] : 'Desktop Chrome';
  return {
    name,
    testDir: `apps/${app}/e2e`,
    use: { ...devices[device], baseURL: appURL(app, port), ...trustStack() },
    ...options,
  };
}

/**
 * Firefox keeps what was typed into forms for the whole browser, not per
 * context, so once one test has sent an address the next test that types it
 * can get the browser's own suggestion list. A click outside that list only
 * closes it: the sign-up specs' press of "Email me a link" sent nothing, now
 * and then, late in a shard (CI run 48748835308).
 */
const noFormHistory = { launchOptions: { firefoxUserPrefs: { 'browser.formfill.enable': false } } };

/** The @a11y specs on a production build, in another browser. */
function a11yProject(app: App, port: number, browser: 'Firefox' | 'WebKit'): Project {
  return project(`${app}-production-${browser.toLowerCase()}`, app, port, {
    grep: /@a11y/,
    grepInvert: /@gallery|@api/,
    use: {
      ...devices[browser === 'WebKit' ? 'Desktop Safari' : 'Desktop Firefox'],
      ...(browser === 'Firefox' ? noFormHistory : {}),
      baseURL: appURL(app, port),
    },
  });
}

const withoutStack = { grepInvert: /@gallery|@api/ };
const policyChecks = { testDir: 'scripts/e2e' };

if (stack) {
  process.env['TPS_E2E_PORTAL_URL'] = appURL('portal', ports.stackPortal);
  process.env['TPS_MAILPIT_URL'] = `http://127.0.0.1:${String(ports.stackMail)}`;
  process.env['TPS_SEED_PASSWORD_FILE'] = join(
    homedir(),
    '.tps',
    'stack',
    stackProject,
    'TPS_STACK_SEED_PASSWORD',
  );
}

const projects = stack
  ? [
      project('console-stack', 'console', ports.stackConsole, { grepInvert: /@gallery/ }),
      project('portal-stack', 'portal', ports.stackPortal, { grepInvert: /@gallery/ }),
      project('csp-console', 'console', ports.stackConsole, policyChecks),
      project('csp-portal', 'portal', ports.stackPortal, policyChecks),
      project('journey', 'console', ports.stackConsole, { testDir: 'e2e' }),
      project('proxy', 'console', ports.stackConsole, { testDir: 'infra/proxy' }),
    ]
  : [
      project('console', 'console', ports.console, { grepInvert: /@api/ }),
      project('portal', 'portal', ports.portal, { grepInvert: /@api/ }),
      project('console-production', 'console', ports.consoleBuild, withoutStack),
      project('portal-production', 'portal', ports.portalBuild, withoutStack),
      ...(chromiumOnly
        ? []
        : [
            a11yProject('console', ports.consoleBuild, 'Firefox'),
            a11yProject('console', ports.consoleBuild, 'WebKit'),
            a11yProject('portal', ports.portalBuild, 'Firefox'),
            a11yProject('portal', ports.portalBuild, 'WebKit'),
          ]),
      project('console-gallery', 'console', ports.galleryBuild, { grep: /@gallery/ }),
      project('csp-console', 'console', ports.consoleBuild, policyChecks),
      project('csp-portal', 'portal', ports.portalBuild, policyChecks),
    ];

const webServer = stack
  ? []
  : [
      viteServer('console', ports.console),
      viteServer('portal', ports.portal),
      buildServer('console', ports.consoleBuild, 'dist', 'production'),
      buildServer('portal', ports.portalBuild, 'dist', 'production'),
      // NODE_ENV=development keeps the gallery in, without the dev server's inline script.
      buildServer('console', ports.galleryBuild, GALLERY_BUILD, 'development'),
    ];

export default defineConfig({
  // Off the stack, every spec stubs the API, so the tests in a file share
  // nothing and can run at once. That lets CI's shards split the tests one
  // by one rather than a whole file at a time, which left two of ten shards
  // running close to an hour while the rest took about 30 minutes. A file
  // that needs its tests in order says so with
  // test.describe.configure({ mode: 'serial' }).
  // The stack's specs share one database, so there a file stays together.
  fullyParallel: !stack,
  // The stack serves the console from containers on the same runner, so a
  // page's first load there can pass five seconds while the runner is busy.
  // Home after switching funder missed the default on its first try and
  // passed on its retry (main, 21 Dec), and CI fails a test that needed one.
  // 42 spec files already wait 15 seconds; on the stack every spec does.
  ...(stack ? { expect: { timeout: 15_000 } } : {}),
  forbidOnly: ci,
  retries: ci ? 2 : 0,
  failOnFlakyTests: ci,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects,
  webServer,
});
