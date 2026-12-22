// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a round's flow (contracts/flow/flow.ts) says about one application:
// the stage it arrives in, whether a move may be made, and whether it needs
// sign-off. Pure functions over the facts the caller reads, so the same rules
// answer the designer's checks, a move and a submission's page.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import type { Flow, FlowCondition, FlowPath } from '../../contracts/index.ts';

/** What conditions read about an application. */
export interface Facts {
  /** Its answers, keyed by form question id. */
  readonly answers: Readonly<Record<string, unknown>>;
  /** Its values for the funder's own fields on applications. */
  readonly grant: Readonly<Record<string, unknown>>;
  /** Its organisation's values for the funder's own fields. */
  readonly organisation: Readonly<Record<string, unknown>>;
  /** The total its budget asks for, in pence, or null with no budget. */
  readonly amountMinor: number | null;
}

/** A value as a condition compares it: an amount by its pence. */
function comparable(value: unknown): unknown {
  if (value !== null && typeof value === 'object' && 'amountMinor' in value) {
    return value.amountMinor;
  }
  return value;
}

const empty = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

const same = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string'
    ? a.trim().toLocaleLowerCase(LANGUAGE) === b.trim().toLocaleLowerCase(LANGUAGE)
    : a === b;

/** The value a condition reads. */
function read(condition: FlowCondition, facts: Facts): unknown {
  switch (condition.source) {
    case 'answer':
      return comparable(facts.answers[condition.ref]);
    case 'grant_field':
      return facts.grant[condition.ref];
    case 'organisation_field':
      return facts.organisation[condition.ref];
    case 'amount':
      return facts.amountMinor;
  }
}

/** Whether one condition holds for the application. */
export function holds(condition: FlowCondition, facts: Facts): boolean {
  const value = read(condition, facts);
  const wanted = condition.value;
  switch (condition.test) {
    case 'answered':
      return !empty(value);
    case 'not_answered':
      return empty(value);
    case 'is':
      return Array.isArray(value) ? value.some((item) => same(item, wanted)) : same(value, wanted);
    case 'is_not':
      return Array.isArray(value)
        ? !value.some((item) => same(item, wanted))
        : !same(value, wanted);
    case 'includes':
      if (Array.isArray(value)) return value.some((item) => same(item, wanted));
      return (
        typeof value === 'string' &&
        typeof wanted === 'string' &&
        value.toLocaleLowerCase(LANGUAGE).includes(wanted.trim().toLocaleLowerCase(LANGUAGE))
      );
    case 'at_least':
      return typeof value === 'number' && typeof wanted === 'number' && value >= wanted;
    case 'at_most':
      return typeof value === 'number' && typeof wanted === 'number' && value <= wanted;
  }
}

/** Whether every condition holds; none always does. */
export const allHold = (conditions: readonly FlowCondition[], facts: Facts) =>
  conditions.every((condition) => holds(condition, facts));

/** The stage a sent application arrives in: the first arrival rule that holds, or none. */
export function arrivalStage(
  flow: Flow | null,
  stageIds: readonly string[],
  facts: Facts,
): string | undefined {
  const known = new Set(stageIds);
  return flow?.arrival.find((item) => known.has(item.to) && allHold(item.when, facts))?.to;
}

/** The drawn path for a move: the one from this stage, or else the one from any stage. */
export function pathFor(flow: Flow, from: string, to: string): FlowPath | undefined {
  return (
    flow.paths.find((path) => path.from === from && path.to === to) ??
    flow.paths.find((path) => path.from === 'any' && path.to === to)
  );
}

/** What the flow says about a move. */
export type MoveRule =
  | { readonly allowed: false; readonly why: 'no_path' | 'conditions' }
  | { readonly allowed: true; readonly signOff: boolean; readonly path: FlowPath | null };

/** Whether a move may be made under the round's flow, and whether it needs sign-off. */
export function moveRule(flow: Flow | null, from: string, to: string, facts: Facts): MoveRule {
  if (flow === null) return { allowed: true, signOff: false, path: null };
  const path = pathFor(flow, from, to);
  if (path === undefined) {
    return flow.open
      ? { allowed: true, signOff: false, path: null }
      : { allowed: false, why: 'no_path' };
  }
  if (!allHold(path.when, facts)) return { allowed: false, why: 'conditions' };
  const signOff =
    path.signOff === 'always' || (path.signOff === 'when' && allHold(path.signOffWhen, facts));
  return { allowed: true, signOff, path };
}

/** The actions to take when an application arrives in a stage, in the order drawn. */
export const actionsFor = (flow: Flow | null, stageId: string) =>
  flow?.actions.filter((action) => action.stage === stageId) ?? [];

/**
 * A short fingerprint of a flow, for its configuration history: the same flow
 * always gives the same one. FNV-1a over the flow as JSON, in hex.
 */
export function fingerprint(flow: Flow | null): string {
  const text = JSON.stringify(flow);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
