// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One ESLint configuration for the workspace (ADR 0001): typed rules from
// typescript-eslint everywhere, React hooks and accessibility rules for the
// console, portal, component library and module screens, and the module
// boundaries (ADR 0016). Formatting is Prettier's job.

import { posix, relative, sep } from 'node:path';

import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const reactFiles = [
  'apps/console/src/**/*.{ts,tsx}',
  'apps/portal/src/**/*.{ts,tsx}',
  'packages/ui/src/**/*.{ts,tsx}',
  'modules/*/src/console/**/*.{ts,tsx}',
  'modules/*/src/portal/**/*.{ts,tsx}',
];

/**
 * Each module under modules/, with the schemas whose generated types its
 * server may import: `moduleIds` and each module's `schemas` in
 * packages/domain/src/platform/modules.ts, less the platform. Written out
 * because the type check of this file does not reach that package;
 * eslint.config.test.ts fails when the two disagree.
 *
 * @type {ReadonlyMap<string, readonly string[]>}
 */
export const MODULES = new Map([
  ['party', ['party']],
  ['grants', ['grants']],
  ['crm', ['crm']],
  ['assure', ['assure']],
  ['forms', ['forms']],
  ['privacy', ['privacy']],
  ['insight', ['insight']],
  ['impact', ['impact']],
  ['finance', ['finance']],
  ['governance', ['governance']],
  ['engage', ['engage']],
  ['connect', ['connect']],
  ['dca', ['dca']],
  ['funds', ['funds']],
  ['people', ['people']],
  ['volunteers', ['volunteers']],
  ['field', ['field']],
  ['finder', ['finder']],
  ['fundraising', ['fundraising']],
  ['cases', ['cases']],
  ['membership', ['membership']],
  ['assist', ['assist']],
  ['atlas', ['atlas']],
  ['passport', ['passport']],
]);
const ENTRY_POINTS = ['contracts', 'server', 'console', 'portal'];

const moduleContracts = [...MODULES.keys()].map(
  (module) => `@pixel-scientists/${module}/contracts`,
);
const moduleServers = [...MODULES.keys()].map((module) => `@pixel-scientists/${module}/server`);

/**
 * Every entry point may import @pixel-scientists/domain and its subpaths, at
 * any depth its `./*` export resolves (such as `platform/subject-access`).
 */
const DOMAIN = /^@pixel-scientists\/domain(?:\/[a-z0-9-]+)*$/;

/**
 * What each entry point may import (ADR 0016) besides @pixel-scientists/domain:
 * the `allowed` specifiers, and relative paths that resolve inside the
 * `reachable` entry points of the same module.
 *
 * @param {string} module
 * @param {readonly string[]} schemas the module's own schemas
 * @returns {Record<string, { reachable: string[], allowed: string[], message: string }>}
 */
function entryPoints(module, schemas) {
  const screens = {
    allowed: [
      'react',
      '@pixel-scientists/ui',
      '@pixel-scientists/ui/form-builder',
      '@pixel-scientists/ui/tool',
      ...moduleContracts,
    ],
    message:
      "Module screens may import only their own contracts, modules' contracts, @pixel-scientists/ui (and its form-builder and tool entries), @pixel-scientists/domain and React",
  };
  return {
    contracts: {
      reachable: ['contracts'],
      allowed: ['zod', ...moduleContracts],
      message:
        "Module contracts may import only zod, @pixel-scientists/domain and modules' contracts",
    },
    server: {
      reachable: ['server', 'contracts'],
      allowed: [
        '@pixel-scientists/db',
        ...schemas.map((schema) => `@pixel-scientists/db/generated/${schema}`),
        ...moduleContracts,
        ...moduleServers,
      ],
      message: `Module server code may import only its own contracts, @pixel-scientists/domain, @pixel-scientists/db with the generated types of its own schema (${schemas.join(', ')}), and modules' contracts and server`,
    },
    console: { reachable: ['console', 'contracts'], ...screens },
    portal: { reachable: ['portal', 'contracts'], ...screens },
  };
}

/** @typedef {Parameters<NonNullable<import('eslint').Rule.NodeListener['CallExpression']>>[0]} CallExpression */
/** @typedef {CallExpression['arguments'][number]} Expression */

const MODULE_FILE = /^modules\/([^/]+)\/src\/([^/]+)\//;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/**
 * The string a module is loaded by, if it is written as a literal.
 *
 * @param {Expression | undefined} source
 * @returns {string | undefined}
 */
function literalSpecifier(source) {
  if (source?.type === 'Literal' && typeof source.value === 'string') return source.value;
  if (source?.type === 'TemplateLiteral' && source.expressions.length === 0) {
    return source.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/**
 * Whether a call loads a module: require(), require.resolve(),
 * import.meta.resolve() or process.getBuiltinModule().
 *
 * @param {CallExpression['callee']} callee
 */
function isLoader(callee) {
  if (callee.type === 'Identifier') return callee.name === 'require';
  if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return false;
  const { object, property } = callee;
  return (
    (object.type === 'Identifier' &&
      ((object.name === 'require' && property.name === 'resolve') ||
        (object.name === 'process' && property.name === 'getBuiltinModule'))) ||
    (object.type === 'MetaProperty' && object.meta.name === 'import' && property.name === 'resolve')
  );
}

/**
 * Every file under modules/ sits in one entry point of a module listed in
 * MODULES, and loads only what that entry point may import, by any means:
 * static and dynamic imports, re-exports, import types, require() and the
 * other loader calls. A relative path must resolve inside a reachable entry
 * point, and not into node_modules or to a test file. Tests themselves are
 * exempt.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
const moduleImports = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const file = relative(import.meta.dirname, context.filename)
      .split(sep)
      .join('/');
    const [, module = '', entry = ''] = MODULE_FILE.exec(file) ?? [];
    const schemas = MODULES.get(module);
    const boundary =
      schemas !== undefined && ENTRY_POINTS.includes(entry)
        ? entryPoints(module, schemas)[entry]
        : undefined;
    if (boundary === undefined) {
      return {
        Program(node) {
          context.report({
            node,
            message:
              'Module code lives in modules/<module>/src/contracts, server, console or portal, for a module listed in eslint.config.js (ADR 0016).',
          });
        },
      };
    }
    if (TEST_FILE.test(file)) return {};

    const reachable = boundary.reachable.map((name) => `modules/${module}/src/${name}/`);
    const folder = posix.dirname(file);
    const { allowed } = boundary;
    const message = `${boundary.message} (ADR 0016).`;

    /**
     * @param {import('eslint').Rule.Node} node
     * @param {Expression | undefined} source
     */
    function check(node, source) {
      const specifier = literalSpecifier(source);
      if (specifier === undefined) {
        context.report({
          node,
          message:
            'Name the module to load as a string literal, so its boundary can be checked (ADR 0016).',
        });
        return;
      }
      const target = /^\.{1,2}(?:\/|$)/.test(specifier)
        ? posix.normalize(posix.join(folder, specifier))
        : undefined;
      const permitted =
        target === undefined
          ? DOMAIN.test(specifier) || allowed.includes(specifier)
          : reachable.some((prefix) => target.startsWith(prefix)) &&
            !target.split('/').includes('node_modules') &&
            !TEST_FILE.test(target.replace(/\?.*$/, ''));
      if (!permitted) context.report({ node, message });
    }

    /** @param {import('eslint').Rule.Node & { source?: Expression | null }} node */
    const checkSource = (node) => {
      if (node.source) check(node, node.source);
    };
    return {
      ImportDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ExportAllDeclaration: checkSource,
      ImportExpression: checkSource,
      TSImportType: checkSource,
      /** @param {import('eslint').Rule.Node & { expression: Expression }} node */
      TSExternalModuleReference(node) {
        check(node, node.expression);
      },
      CallExpression(node) {
        if (isLoader(node.callee)) check(node, node.arguments[0]);
      },
    };
  },
};

/**
 * The module boundaries (ADR 0016). The apps may import any module entry point.
 *
 * @type {import('eslint').Linter.Config[]}
 */
export const moduleBoundaries = [
  {
    files: ['modules/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    plugins: { modules: { rules: { imports: moduleImports } } },
    rules: { 'modules/imports': 'error' },
  },
];

/** The 360Giving converter's source, and its core, which also runs in a browser. */
const CONVERTER = 'tools/360-converter/src';
const CONVERTER_CORE = ['convert.ts', 'csv.ts', 'messages.ts'].map(
  (file) => `${CONVERTER}/${file}`,
);
const CONVERTER_IMPORTS = String.raw`@pixel-scientists/domain(?:/[a-z0-9-]+)*$|@pixel-scientists/[a-z0-9-]+/contracts$|\./[^/]+$`;

/**
 * What the converter may import: @pixel-scientists/domain, modules'
 * contracts and its own files, never a module's server or the database
 * package, and Node.js built-ins only outside its core. Imports are static,
 * so each can be checked. Tests are exempt.
 *
 * @param {boolean} node whether Node.js built-ins are allowed
 * @returns {import('eslint').Linter.RulesRecord}
 */
const converterImports = (node) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          regex: `^(?!${CONVERTER_IMPORTS}${node ? '|node:' : ''})`,
          message: node
            ? "The converter may import only @pixel-scientists/domain, modules' contracts, its own files and Node.js built-ins."
            : "The converter's core runs in a browser too: it may import only @pixel-scientists/domain, modules' contracts and its own files.",
        },
      ],
    },
  ],
  'no-restricted-syntax': [
    'error',
    { selector: 'ImportExpression', message: "Load the converter's modules with static imports." },
  ],
});

/** @type {import('eslint').Linter.Config[]} */
export const toolBoundaries = [
  { files: [`${CONVERTER}/**/*.ts`], ignores: ['**/*.test.ts'], rules: converterImports(true) },
  { files: CONVERTER_CORE, rules: converterImports(false) },
];

const FORMATS =
  'Format with formatNumber(), formatMoney(), formatDay(), momentWords(), numberFormatOf() or dateFormatOf() from @pixel-scientists/domain/platform, so it follows the country people chose (ADR 0064).';

/** A country written into a format, which every funder would then see. */
export const fixedFormats = [
  {
    selector: "Literal[value='en-GB']",
    message: `${FORMATS} For sorting, letter case and names, use LANGUAGE.`,
  },
  {
    selector:
      "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/][arguments.0.value!='en-CA']",
    message: FORMATS,
  },
  {
    selector: "NewExpression[callee.property.name='NumberFormat']",
    message: FORMATS,
  },
];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      'playwright-report/',
      'test-results/',
      // Semgrep's rule tests hold deliberately bad code.
      'infra/semgrep/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/consistent-type-imports': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  {
    // Numbers, amounts, dates and times follow the funder's or member's country
    // (ADR 0064): packages/domain/src/platform/formats.ts writes them all.
    files: ['{apps,modules,packages}/*/{src,seed}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/preview/**', 'packages/domain/src/platform/formats.ts'],
    rules: { 'no-restricted-syntax': ['error', ...fixedFormats] },
  },
  {
    files: reactFiles,
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: reactFiles,
    ...jsxA11y.configs.strict,
  },
  {
    files: reactFiles,
    rules: {
      // Preflight's list-style: none makes Safari with VoiceOver drop the list
      // role, so lists put it back with role="list".
      'jsx-a11y-x/no-redundant-roles': [
        'error',
        { nav: ['navigation'], ol: ['list'], ul: ['list'] },
      ],
      // A region that scrolls sideways, such as a wide table's, must take
      // focus so keyboard users can scroll it (axe: scrollable-region-focusable).
      'jsx-a11y-x/no-noninteractive-tabindex': [
        'error',
        { roles: ['tabpanel', 'region'], tags: [] },
      ],
    },
  },
  moduleBoundaries,
  toolBoundaries,
  {
    files: ['apps/*/e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              message:
                'Import test and expect from scripts/e2e/fixtures.ts, which fails a test that breaks the Content Security Policy.',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
);
