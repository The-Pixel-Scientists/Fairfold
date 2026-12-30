// SPDX-License-Identifier: AGPL-3.0-or-later

import { getTrusteePolicies } from '@pixel-scientists/governance/contracts';
import type { LibraryPolicy } from '@pixel-scientists/governance/contracts';
import { Link, Tag, useTenantDay } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, card, dayOf } from './parts.tsx';
import { BOARD_PATH, boardPolicyPath } from './paths.ts';

const read = () => callApi(getTrusteePolicies, {});

/** The day a policy was read, where the organisation is. */
function ReadOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{dayOf(tenantDay(at))}</>;
}

const PolicyCards = ({ policies }: { policies: readonly LibraryPolicy[] }) => (
  <ul role="list" className="flex flex-col gap-4">
    {policies.map((policy) => (
      <li key={policy.id} className={card}>
        <h3 className="text-lg font-semibold">
          <Link
            to={boardPolicyPath(policy.id)}
            className={`${standaloneLink} [overflow-wrap:anywhere]`}
          >
            {policy.title}
          </Link>
        </h3>
        {policy.summary !== '' && (
          <p className="max-w-prose text-body text-ink">{policy.summary}</p>
        )}
        <p className="flex flex-wrap items-center gap-2 text-body text-muted">
          <span>In force from {dayOf(policy.effectiveOn)}</span>
          {policy.readAt !== null && (
            <Tag tone="success">
              Read <ReadOn at={policy.readAt} />
            </Tag>
          )}
        </p>
      </li>
    ))}
  </ul>
);

/** The policies a trustee may read, those still asked of them first (#394). */
export default function BoardPoliciesPage() {
  const { read: state, retry } = useRead(read);
  return (
    <BoardScreen>
      <ReadPage
        title="Policies"
        breadcrumbs={[boardCrumb, { label: 'Policies' }]}
        read={state}
        retry={retry}
        missing={{
          text: 'You do not sit on any of our groups at the moment.',
          to: BOARD_PATH,
          link: 'Go to your board page',
        }}
      >
        {({ policies }) => {
          const waiting = policies.filter((policy) => policy.asked && policy.readAt === null);
          const others = policies.filter((policy) => !waiting.includes(policy));
          return (
            <>
              <Block title="For you to read">
                {waiting.length === 0 ? (
                  <p className="text-body text-ink">
                    You have read everything you are asked to. We will ask again when a new version
                    comes into force.
                  </p>
                ) : (
                  <PolicyCards policies={waiting} />
                )}
              </Block>
              {others.length > 0 && (
                <Block title="Other policies in force">
                  <PolicyCards policies={others} />
                </Block>
              )}
            </>
          );
        }}
      </ReadPage>
    </BoardScreen>
  );
}
