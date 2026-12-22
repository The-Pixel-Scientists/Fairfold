// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers on Governance's landing page: one tile for each the member
// may open, with the figure that matters most, and what the member is asked
// to do themselves.

import { call } from '@pixel-scientists/domain/api';
import { Link, Panel, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { listIncidents, listPolicies, listRisks } from '../contracts/index.ts';
import { InterestsAsked, PoliciesAsked } from './MemberHome.tsx';
import { addressOf, INCIDENTS_PATH, POLICIES_PATH, RISKS_PATH } from './paths.ts';
import { plural } from './registers/parts.tsx';

const loadRisks = () => call(listRisks, { query: {} });
const loadPolicies = () => call(listPolicies, { query: {} });
const loadIncidents = () => call(listIncidents, { query: {} });

function Tile({
  title,
  to,
  figure,
  detail,
  needs,
}: {
  title: string;
  to: string;
  figure: string;
  detail: string;
  needs: readonly { count: number; words: string; to: string }[];
}) {
  const waiting = needs.filter(({ count }) => count > 0);
  return (
    <Panel
      title={title}
      headingLevel="h3"
      actions={<Link to={to}>See all {title.toLowerCase()}</Link>}
    >
      <p>
        <span className="block text-2xl font-semibold tracking-tight text-ink">{figure}</span>
        <span className="text-body text-muted">{detail}</span>
      </p>
      {waiting.length === 0 ? (
        <p className="text-body text-muted">Nothing is waiting.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-body">
          {waiting.map(({ words, to: there }) => (
            <li key={words}>
              <Link to={there}>{words}</Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RisksTile() {
  const { state, retry } = useLoad(loadRisks);
  return (
    <WhenLoaded state={state} label="Loading the risks" retry={retry}>
      {({ figures }) => (
        <Tile
          title="Risks"
          to={RISKS_PATH}
          figure={`${String(figures.high)} high`}
          detail={`Of ${plural(figures.open, 'open risk')}`}
          needs={[
            {
              count: figures.overdue,
              words: `${plural(figures.overdue, 'review')} overdue`,
              to: addressOf(RISKS_PATH, { need: 'overdue' }),
            },
            {
              count: figures.noOwner,
              words: `${plural(figures.noOwner, 'risk')} nobody owns`,
              to: addressOf(RISKS_PATH, { need: 'no_owner' }),
            },
          ]}
        />
      )}
    </WhenLoaded>
  );
}

function PoliciesTile() {
  const { state, retry } = useLoad(loadPolicies);
  return (
    <WhenLoaded state={state} label="Loading the policies" retry={retry}>
      {({ figures }) => (
        <Tile
          title="Policies"
          to={POLICIES_PATH}
          figure={
            figures.asked === 0
              ? String(figures.current)
              : `${String(Math.floor((figures.read / figures.asked) * 100))}% read`
          }
          detail={
            figures.asked === 0
              ? 'Nobody is asked to read one yet'
              : `Across ${plural(figures.current, 'policy', 'policies')}`
          }
          needs={[
            {
              count: figures.review,
              words: `${plural(figures.review, 'review')} due`,
              to: addressOf(POLICIES_PATH, { need: 'review' }),
            },
            {
              count: figures.draft,
              words: `${plural(figures.draft, 'draft')} to approve`,
              to: addressOf(POLICIES_PATH, { need: 'draft' }),
            },
          ]}
        />
      )}
    </WhenLoaded>
  );
}

function IncidentsTile() {
  const { state, retry } = useLoad(loadIncidents);
  return (
    <WhenLoaded state={state} label="Loading the incidents" retry={retry}>
      {({ figures }) => (
        <Tile
          title="Incidents"
          to={INCIDENTS_PATH}
          figure={`${String(figures.open)} open`}
          detail={`${String(figures.year)} in the last twelve months`}
          needs={[
            {
              count: figures.serious,
              words: `${plural(figures.serious, 'serious one')} still open`,
              to: addressOf(INCIDENTS_PATH, { need: 'serious' }),
            },
            {
              count: figures.noOwner,
              words: `${String(figures.noOwner)} with nobody dealing with ${figures.noOwner === 1 ? 'it' : 'them'}`,
              to: addressOf(INCIDENTS_PATH, { need: 'no_owner' }),
            },
          ]}
        />
      )}
    </WhenLoaded>
  );
}

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** What the member is asked to do themselves: read policies, confirm their interests. */
export function AskedOfYou() {
  const library = useCan('governance.policies.read');
  const own = useCan('governance.interests.declare');
  if (!library && !own) return null;
  return (
    <Group id="asked-of-you" title="For you">
      <div className="grid gap-3 lg:grid-cols-2">
        {library && <PoliciesAsked />}
        {own && <InterestsAsked />}
      </div>
    </Group>
  );
}

export function RegistersSection() {
  const policies = useCan('governance.policies.manage');
  const incidents = useCan('governance.incidents.read');
  return (
    <Group id="registers" title="Registers">
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <RisksTile />
        {policies && <PoliciesTile />}
        {incidents && <IncidentsTile />}
      </div>
    </Group>
  );
}
