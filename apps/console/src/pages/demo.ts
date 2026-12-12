// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's personas for the root page (ADR 0051): listed by the API only in
// a hosted demo, and a 404 anywhere else.

import { ProblemError } from '@pixel-scientists/domain/api';
import { listDemoPersonas, signInAsDemoPersona } from '@pixel-scientists/domain/auth';
import type { DemoPersonaId } from '@pixel-scientists/domain/auth';
import { markDemoTab } from '@pixel-scientists/ui';
import type { DemoPersonaItem } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';

/** The personas, or null when this is not a demo. */
export async function loadPersonas(): Promise<readonly DemoPersonaItem[] | null> {
  try {
    return (await callApi(listDemoPersonas, {})).personas;
  } catch (error) {
    if (error instanceof ProblemError && error.status === 404) return null;
    throw error;
  }
}

/** Sign in as a console persona, then open their first page with a fresh page. */
export async function signInAs(persona: DemoPersonaItem): Promise<void> {
  await callApi(signInAsDemoPersona, { body: { persona: persona.id as DemoPersonaId } });
  // So the signed-out and sign-in pages of this tab can point back to the personas.
  markDemoTab();
  window.location.assign(`${new URL(persona.start).pathname}${persona.tenant}${persona.path}`);
}
