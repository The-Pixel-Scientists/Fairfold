// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Confirming it is you in a demo (ADR 0051). A persona has no password, so
// the step-up dialog could never be answered, and everything behind it
// (merges, releases, approvals, settings) was out of reach five minutes after
// choosing a persona. In a tab that signed in as a persona, the dialog
// offers to sign in as that same persona again instead: the demo's own
// sign-in gives a session that has just been confirmed. It never offers
// anyone else, so it cannot switch who is signed in.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { demoPersonas, signInAsDemoPersona } from '@pixel-scientists/domain/auth';
import type { DemoPersonaId } from '@pixel-scientists/domain/auth';

import type { SessionData } from '../session/types.ts';
import { isDemoTab } from './demoTab.tsx';

export interface StepUpCredentials {
  password: string;
  code: string;
}

/** The persona to sign in as again, in place of a password and code. */
export interface DemoStepUp {
  persona: DemoPersonaId;
}

/** What the step-up dialog answers with: a password and code, or, in a demo, the persona. */
export type StepUpAnswer = StepUpCredentials | DemoStepUp;

export interface DemoStepUpPersona {
  id: DemoPersonaId;
  name: string;
}

/** The persona this demo tab is signed in as, by the session's address, or null anywhere else. */
export function demoPersonaFor(email: string | null | undefined): DemoStepUpPersona | null {
  if (email === null || email === undefined || !isDemoTab()) return null;
  const persona = demoPersonas.find((each) => each.email === email.toLowerCase());
  return persona === undefined ? null : { id: persona.id, name: persona.name };
}

const DEMO_FAILED =
  'The demo could not confirm you. Choose a persona again from the start page, then try again.';

/**
 * The session once the person is confirmed: the demo's sign-in for a
 * persona, otherwise `withPassword`, which calls the app's step-up route and
 * says what went wrong in its own words.
 */
export async function confirmedSession(
  answer: StepUpAnswer,
  withPassword: (credentials: StepUpCredentials) => Promise<SessionData>,
): Promise<SessionData> {
  if (!('persona' in answer)) return withPassword(answer);
  try {
    return await call(signInAsDemoPersona, { body: { persona: answer.persona } });
  } catch {
    throw new ProblemError(409, DEMO_FAILED);
  }
}
