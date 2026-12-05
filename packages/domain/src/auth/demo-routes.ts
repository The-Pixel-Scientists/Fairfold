// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's personas and their routes (ADR 0050). The API registers these
// routes only with TPS_DEMO=1, on a database that carries the demo mark;
// anywhere else they answer 404. Each persona is a fixed account that the
// demo seed writes, at a .example address that no one can receive mail at,
// so sign-up or an invitation can never make one.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import type { App } from '../platform/access.ts';
import { sessionSchema } from './schemas.ts';

export interface DemoPersona {
  /** What the sign-in route takes to name the persona. */
  readonly id: string;
  readonly app: App;
  /** The funder whose console or portal the persona signs in to. */
  readonly tenant: string;
  /** The account's address, which the demo seed gives it. */
  readonly email: string;
  readonly name: string;
  /** What they do, as a visitor would put it. */
  readonly title: string;
  /** What a visitor can try as them. */
  readonly summary: string;
}

/** Every persona, in the order the demo shows them. */
export const demoPersonas = [
  {
    id: 'applicant',
    app: 'portal',
    tenant: 'northfield',
    email: 'samir.haddad@applicants.northfield.example',
    name: 'Samir Haddad',
    title: 'Applicant',
    summary:
      'A volunteer at a youth football club. See an application under review, and how a funder looks from the outside.',
  },
  {
    id: 'programme-manager',
    app: 'console',
    tenant: 'northfield',
    email: 'ada.morgan@northfield.example',
    name: 'Ada Morgan',
    title: 'Grant manager',
    summary:
      'Runs the Community Spaces Fund. Triage applications, move them through stages and record decisions.',
  },
  {
    id: 'reviewer',
    app: 'console',
    tenant: 'northfield',
    email: 'owen.hughes@northfield.example',
    name: 'Owen Hughes',
    title: 'Assessor',
    summary: 'Scores applications against the rubric. One review is in, one is half done.',
  },
  {
    id: 'funder-admin',
    app: 'console',
    tenant: 'northfield',
    email: 'sunita.rao@northfield.example',
    name: 'Sunita Rao',
    title: 'Funder administrator',
    summary: 'Looks after the team, tools, look and settings for Northfield Community Trust.',
  },
  {
    id: 'due-diligence',
    app: 'console',
    tenant: 'linnetford',
    email: 'lowri.owusu@linnetford.example',
    name: 'Lowri Owusu',
    title: 'Due diligence officer',
    summary:
      'Checks the organisations behind applications at Linnetford Community Foundation, which uses every tool.',
  },
] as const satisfies readonly DemoPersona[];

export type DemoPersonaId = (typeof demoPersonas)[number]['id'];

const personaIds = demoPersonas.map(({ id }) => id) as [DemoPersonaId, ...DemoPersonaId[]];

const common = { audience: 'auth', module: 'platform', permission: null, scope: null } as const;

export const listDemoPersonas = defineRoute({
  ...common,
  method: 'GET',
  path: '/auth/demo/personas',
  summary: 'List the demo personas (demo deployments only)',
  session: 'none',
  responses: {
    200: z.strictObject({
      personas: z
        .array(
          z.strictObject({
            id: z.enum(personaIds),
            app: z.enum(['console', 'portal']),
            tenant: z.string().max(63),
            name: z.string().max(100),
            title: z.string().max(100),
            summary: z.string().max(300),
            /** The persona's app's root, where its button is. */
            start: z.url().max(300),
          }),
        )
        .max(20),
    }),
  },
});

export const signInAsDemoPersona = defineRoute({
  ...common,
  method: 'POST',
  path: '/auth/demo/sign-in',
  summary: 'Sign in as a demo persona (demo deployments only)',
  session: 'none',
  body: z.strictObject({ persona: z.enum(personaIds) }),
  responses: { 200: sessionSchema },
});
