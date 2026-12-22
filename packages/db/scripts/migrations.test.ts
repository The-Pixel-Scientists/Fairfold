// SPDX-License-Identifier: AGPL-3.0-or-later

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SqlFolderMigrationProvider } from './migrations.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tps-migrations-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function addMigration(name: string, files: Record<string, string>): Promise<void> {
  await mkdir(join(root, name));
  for (const [file, text] of Object.entries(files)) {
    await writeFile(join(root, name, file), text);
  }
}

describe('SqlFolderMigrationProvider', () => {
  it('treats a missing migrations folder as no migrations', async () => {
    const provider = new SqlFolderMigrationProvider(join(root, 'missing'));
    await expect(provider.getMigrations()).resolves.toEqual({});
  });

  it('returns one migration per folder, with up and down', async () => {
    await addMigration('0001_app_schema', { 'up.sql': 'SELECT 1;', 'down.sql': 'SELECT 2;' });
    await addMigration('0002_party_core', { 'up.sql': 'SELECT 3;', 'down.sql': 'SELECT 4;' });
    await writeFile(join(root, 'README.md'), 'Notes are ignored.');

    const migrations = await new SqlFolderMigrationProvider(root).getMigrations();

    expect(Object.keys(migrations).sort()).toEqual(['0001_app_schema', '0002_party_core']);
    expect(Object.keys(migrations['0001_app_schema'] ?? {}).sort()).toEqual(['down', 'up']);
  });

  it('refuses a folder without down.sql', async () => {
    await addMigration('0001_app_schema', { 'up.sql': 'SELECT 1;' });
    await expect(new SqlFolderMigrationProvider(root).getMigrations()).rejects.toThrow(
      'needs both up.sql and down.sql; down.sql is missing',
    );
  });

  it('refuses an empty SQL file', async () => {
    await addMigration('0001_app_schema', { 'up.sql': 'SELECT 1;', 'down.sql': '  \n' });
    await expect(new SqlFolderMigrationProvider(root).getMigrations()).rejects.toThrow('is empty');
  });

  it('refuses a folder that is not named NNNN_<schema>_<description>', async () => {
    for (const name of [
      '1_app_schema',
      '0001-app-schema',
      '0001_App_schema',
      '0001_app',
      '0001_app_',
    ]) {
      await rm(root, { recursive: true, force: true });
      await mkdir(root);
      await addMigration(name, { 'up.sql': 'SELECT 1;', 'down.sql': 'SELECT 2;' });
      await expect(new SqlFolderMigrationProvider(root).getMigrations()).rejects.toThrow(
        `Migration folder ${name} must be named NNNN_<schema>_<description>`,
      );
    }
  });

  it('refuses a schema it does not know, naming the folder', async () => {
    await addMigration('0003_billing_invoices', { 'up.sql': 'SELECT 1;', 'down.sql': 'SELECT 2;' });
    await expect(new SqlFolderMigrationProvider(root).getMigrations()).rejects.toThrow(
      'Migration folder 0003_billing_invoices names the unknown schema billing. Use one of app, auth, party, grants, crm, assure, forms, privacy, insight, impact, finance, governance, engage, connect, dca, funds, people, volunteers, field, finder, fundraising, cases, membership, assist, atlas, passport.',
    );
  });

  it("accepts a folder for each later module's schema", async () => {
    const names = [
      'crm',
      'assure',
      'forms',
      'privacy',
      'insight',
      'impact',
      'finance',
      'governance',
      'engage',
      'connect',
      'dca',
      'funds',
      'people',
      'volunteers',
      'field',
      'finder',
      'fundraising',
      'cases',
      'membership',
      'assist',
      'atlas',
      'passport',
    ].map((schema, index) => `${String(index + 1).padStart(4, '0')}_${schema}_schema`);
    for (const name of names) {
      await addMigration(name, { 'up.sql': 'SELECT 1;', 'down.sql': 'SELECT 2;' });
    }
    const migrations = await new SqlFolderMigrationProvider(root).getMigrations();
    expect(Object.keys(migrations).sort()).toEqual(names);
  });

  it('refuses two migrations with the same number', async () => {
    await addMigration('0001_app_schema', { 'up.sql': 'SELECT 1;', 'down.sql': 'SELECT 2;' });
    await addMigration('0001_app_tenancy', { 'up.sql': 'SELECT 3;', 'down.sql': 'SELECT 4;' });
    await expect(new SqlFolderMigrationProvider(root).getMigrations()).rejects.toThrow(
      'share the number 0001',
    );
  });
});
