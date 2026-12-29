// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's personas and their routes (ADR 0051). The API registers these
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
  /** The workspace whose console or portal the persona signs in to. */
  readonly tenant: string;
  /** Where in the funder's pages the persona starts, such as /reviews. */
  readonly path: string;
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
    path: '/applications',
    app: 'portal',
    tenant: 'hollinsea',
    email: 'jordan.heslop@applicants.hollinsea.example',
    name: 'Jordan Heslop',
    title: 'Applicant',
    summary:
      'Runs a laptop refurbishing charity in Brantmoor. Their Digital Inclusion award has come through, and a new application is half written.',
  },
  {
    id: 'declined-applicant',
    path: '/applications',
    app: 'portal',
    tenant: 'hollinsea',
    email: 'mark.hedley@applicants.hollinsea.example',
    name: 'Mark Hedley',
    title: 'Applicant who was turned down',
    summary:
      'Runs a gaming collective in Coldwell Staithes. Their Digital Inclusion application was declined, with feedback. They are also treasurer of Edderby Growers, whose grant agreement waits for a second signature.',
  },
  {
    id: 'trustee',
    path: '/board',
    app: 'portal',
    tenant: 'hollinsea',
    email: 'aileen.forsyth@board.hollinsea.example',
    name: 'Aileen Forsyth',
    title: 'Chair of trustees',
    summary:
      'Chairs the board. A meeting is coming up with its pack to read, and there are policies to read and interests to confirm.',
  },
  {
    id: 'programme-manager',
    // Home: what is waiting for them, then how their grants stand.
    path: '/',
    app: 'console',
    tenant: 'hollinsea',
    email: 'callum.armstrong@hollinsea.example',
    name: 'Callum Armstrong',
    title: 'Grant manager',
    summary:
      'Runs three funds: one at panel, one closing in five days, one still being planned. Decisions to release and reports to chase.',
  },
  {
    id: 'reviewer',
    path: '/reviews',
    app: 'console',
    tenant: 'hollinsea',
    email: 'grace.milburn@hollinsea.example',
    name: 'Grace Milburn',
    title: 'Assessor',
    summary:
      'Scores Digital Inclusion Fund applications against the rubric. One review is half done, one not started.',
  },
  {
    id: 'funder-admin',
    path: '/team',
    app: 'console',
    tenant: 'hollinsea',
    email: 'maeve.robson@hollinsea.example',
    name: 'Maeve Robson',
    title: 'Funder administrator',
    summary: 'Looks after the team, tools, look and settings for Hollinsea Community Foundation.',
  },
  {
    id: 'due-diligence',
    path: '/assure/visits',
    app: 'console',
    tenant: 'hollinsea',
    email: 'hannah.bell@hollinsea.example',
    name: 'Hannah Bell',
    title: 'Due diligence officer',
    summary:
      'Checks the groups behind applications, visits grantees and follows up what they still owe.',
  },
  {
    id: 'analyst',
    path: '/insight',
    app: 'console',
    tenant: 'hollinsea',
    email: 'imogen.shaw@hollinsea.example',
    name: 'Imogen Shaw',
    title: 'Analyst',
    summary:
      'Builds the reports and dashboards the team reads, and prepares the open data file of grants for a named person to check and publish.',
  },
  {
    id: 'charity-manager',
    path: '/organisation-profile',
    app: 'console',
    tenant: 'digitalden',
    email: 'priya.ramsden@digitalden.example',
    name: 'Priya Ramsden',
    title: 'Charity manager',
    summary:
      'Runs Brantmoor Digital Den, the charity Jordan applies for: its bids, volunteers, members and contacts. Hollinsea has asked for its profile, and a bid is waiting for her to sign off.',
  },
  {
    id: 'case-worker',
    path: '/cases',
    app: 'console',
    tenant: 'hollinsea',
    email: 'owen.charlton@hollinsea.example',
    name: 'Owen Charlton',
    title: 'Case worker',
    summary:
      'Supports people one to one. Opens any digital coaching case, but only the support cases they are on. A plan to keep up with, and a review that is overdue.',
  },
  {
    id: 'case-manager',
    path: '/cases',
    app: 'console',
    tenant: 'hollinsea',
    email: 'nadia.forster@hollinsea.example',
    name: 'Nadia Forster',
    title: 'Case manager',
    summary:
      'Decides who the support service takes on, shares out the work, and watches the waiting list month by month.',
  },
  {
    id: 'safeguarding-lead',
    path: '/cases',
    app: 'console',
    tenant: 'hollinsea',
    email: 'ruth.dixon@hollinsea.example',
    name: 'Ruth Dixon',
    title: 'Safeguarding lead',
    summary:
      'Hears about serious concerns, and can open a restricted case in an emergency. Each time is recorded and somebody else reviews it.',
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
            path: z
              .string()
              .regex(/^\/[a-z0-9/-]*$/)
              .max(100),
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
