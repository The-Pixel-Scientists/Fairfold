// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes an agent may propose (ADR 0082): which routes offer one, and how
// connect reaches them. A module offers a change by marking its route's
// contract `proposes` and saying, beside the handler, how the record is
// read for a person. connect keeps the proposal; this file is the way from
// it to the route.
//
// Nothing here trusts the proposal. Each time a change is shown or made,
// every check the policy makes for the route is made again, on the member's
// own session, and the body is parsed again through the route's own schema.
// The route's handler then runs in the same transaction, as that member, so
// its audit events, its history and its refusals are the ones it always
// has, and the change and the decision are kept together or not at all.
//
// An agent's call never reaches a handler here. It is checked as the
// member's own request would be, narrowed to the one change its tool
// proposes and to its connection's ceiling, and what it asked for is kept.

import type { ChangeGate, ProposalTool } from '@pixel-scientists/connect/server';
import { funderFormats } from '@pixel-scientists/db';
import {
  isRawBody,
  PROPOSAL_REASON,
  proposalName,
  proposalOf,
  type ProposedValues,
  type MemberRoute,
} from '@pixel-scientists/domain/api';
import {
  fieldForIssue,
  formatNumber,
  messageForIssue,
  moduleReady,
  type FieldProblem,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import type { MemberContext } from '../context.ts';
import { alsoMay, withTenantScope } from '../policy/index.ts';
import { ApiError } from '../problems.ts';
import type { AnyProposal, Route } from '../routes/register.ts';

/** One change agents may propose: its tool, and the route that makes it. */
export interface ProposableRoute {
  readonly tool: ProposalTool;
  readonly contract: MemberRoute;
  readonly handler: Route['handler'];
  readonly proposal: AnyProposal;
  readonly change: z.ZodObject;
}

/** Only changes open across the tenant are ever proposed, so this is the one rule to resolve. */
const resolvers = withTenantScope({});

/** Every change the routes let an agent propose. */
export function proposableRoutes(routes: readonly Route[]): readonly ProposableRoute[] {
  return routes.flatMap(({ contract, handler, proposal }): ProposableRoute[] => {
    // A tool still being built offers agents nothing either.
    if (!moduleReady(contract.module) || contract.audience !== 'console') return [];
    const proposes = proposalOf(contract);
    const name = proposalName(contract);
    if (proposes === null || name === null || proposal === undefined) return [];
    return [
      {
        tool: {
          name,
          title: proposes.title,
          module: contract.module,
          carries: proposes.carries,
          does: 'proposes',
          permission: contract.permission,
          needs: [contract.permission, 'connect.proposals.decide'],
          fields: proposes.fields,
        },
        contract,
        handler,
        proposal,
        change: proposes.change,
      },
    ];
  });
}

export const reasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .describe('Why the change is right, in a sentence or two, for the person who decides');

/** What a proposing tool takes: the path's parameters, the change and why, as one flat object. */
export function proposalInput({ contract, change }: ProposableRoute): z.ZodObject {
  const params = contract.params instanceof z.ZodObject ? contract.params.shape : {};
  return z.strictObject({ ...params, ...change.shape, [PROPOSAL_REASON]: reasonSchema });
}

/** A proposal's arguments, taken apart; or a refusal that names each one to fix and repeats none. */
export function readProposal(
  { contract, change }: ProposableRoute,
  args: Readonly<Record<string, unknown>>,
): { params: unknown; change: unknown; reason: string } {
  const problems: FieldProblem[] = [];
  const parse = (schema: z.ZodType | undefined, given: unknown): unknown => {
    if (schema === undefined) return {};
    const parsed = schema.safeParse(given);
    if (parsed.success) return parsed.data;
    problems.push(
      ...parsed.error.issues.map((issue) => ({
        // The agent sent one flat object, so each is named as it named it.
        field: fieldForIssue('body', issue).replace(/^body\./, ''),
        message: messageForIssue(issue),
      })),
    );
    return undefined;
  };
  const names = Object.keys(contract.params instanceof z.ZodObject ? contract.params.shape : {});
  const pick = (wanted: (name: string) => boolean) =>
    Object.fromEntries(Object.entries(args).filter(([name]) => wanted(name)));
  const params = parse(
    contract.params,
    pick((name) => names.includes(name)),
  );
  const said = parse(z.object({ reason: reasonSchema }), {
    reason: args[PROPOSAL_REASON] ?? '',
  }) as { reason: string } | undefined;
  const changed = parse(
    change,
    pick((name) => !names.includes(name) && name !== PROPOSAL_REASON),
  );
  if (problems.length > 0) {
    throw new ApiError(400, 'Check what was sent, then try again.', { errors: problems });
  }
  return { params, change: changed, reason: said?.reason ?? '' };
}

/** The body the change's route would be sent, read through that route's own schema. */
function bodyOf({ contract, proposal }: ProposableRoute, now: ProposedValues, change: unknown) {
  if (contract.body === undefined || isRawBody(contract.body)) return null;
  return contract.body.safeParse(
    proposal.body?.(now, change) ?? { ...now, ...(change as ProposedValues) },
  );
}

/** connect's way to the changes other modules offer, each checked as its own route is. */
export function changeGate(all: () => readonly ProposableRoute[]): ChangeGate<MemberContext> {
  const named = (name: string): ProposableRoute => {
    const found = all().find(({ tool }) => tool.name === name);
    if (found === undefined) throw new ApiError(404);
    return found;
  };
  /** The route's own checks, on the member's own session, and its parameters as it would read them. */
  const allow = async (
    { contract }: ProposableRoute,
    {
      tx,
      context,
      params,
    }: Pick<Parameters<ChangeGate<MemberContext>['open']>[0], 'tx' | 'context' | 'params'>,
  ): Promise<unknown> => {
    const parsed = contract.params?.safeParse(params);
    if (parsed?.success === false) throw new ApiError(404);
    // An agent's own call has been through the same checks already, narrowed to its tool.
    if (context.session.agent === undefined) {
      await alsoMay(tx, {
        route: contract,
        context,
        input: { params: parsed?.data, query: undefined, body: undefined },
        resolvers,
      });
    }
    return parsed?.data;
  };
  return {
    tools: () => all().map(({ tool }) => tool),
    async open({ tx, context, tool, params }) {
      const change = named(tool);
      const allowed = await allow(change, { tx, context, params });
      return change.proposal.read({ tx, context, params: allowed });
    },
    becomes(tool, now, change) {
      const { proposal } = named(tool);
      return proposal.becomes?.(now, change) ?? { ...(change as Record<string, unknown>) };
    },
    fits: (tool, now, change) => bodyOf(named(tool), now, change)?.success === true,
    async words({ tx, context, tool, params, values }) {
      const change = named(tool);
      const allowed = await allow(change, { tx, context, params });
      const formats = await funderFormats(tx);
      const said = (await change.proposal.words?.({ tx, context, params: allowed, values })) ?? {};
      return Object.fromEntries(
        Object.entries(values).map(([field, value]) => [
          field,
          Object.hasOwn(said, field) ? (said[field] ?? null) : plainWords(value, formats),
        ]),
      );
    },
    async make({ tx, context, tool, params, now, change }) {
      const found = named(tool);
      if (context.session.agent !== undefined) {
        throw new Error('An agent asked to make a change, and only a person does.');
      }
      const allowed = await allow(found, { tx, context, params });
      const read = bodyOf(found, now, change);
      if (read?.success !== true) {
        throw new ApiError(
          409,
          'This change no longer fits the record, so it was not made. Decline it, or make the change yourself.',
        );
      }
      await found.handler({
        tx,
        context,
        input: { params: allowed, query: undefined, body: read.data },
      });
    },
  };
}

/** A plain value in words, its numbers written the way the funder chose. A module gives its own for an id, a code or a structure. */
export function plainWords(value: unknown, formats: FormatCountry): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return formatNumber(value, {}, formats);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    const items = value.map((item) => plainWords(item, formats)).filter((item) => item !== null);
    return items.length === 0 ? null : items.join(', ');
  }
  // A module that offers a structure says what it means; until it does, nothing is made up.
  throw new Error('A part of a proposed change has no words for its value.');
}
