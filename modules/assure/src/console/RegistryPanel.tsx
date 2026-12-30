// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney } from '@pixel-scientists/domain/platform';
import { countryName } from '@pixel-scientists/party/contracts';
import {
  Button,
  Notice,
  Panel,
  SummaryList,
  Link,
  Tag,
  WhenLoaded,
  asProblem,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import type {
  LookupOfficer,
  LookupSnapshot,
  OrganisationLookups,
  Registry,
} from '../contracts/index.ts';
import { linkOfficer, loadLookups, loadOfficers, refreshLookup } from './loaders.ts';
import { RecordPicker, type Found } from './visits/RecordPicker.tsx';
import {
  formatDay,
  formatMoment,
  isStale,
  officersGone,
  officerRoleWords,
  registryCredit,
  registryWords,
  statusWords,
} from './words.ts';

/** How often a refresh is checked, and how many times, before the panel stops waiting. */
export const POLL_INTERVAL_MS = 3000;
export const POLL_LIMIT = 10;

const NOT_FOUND_WORDS =
  'The register has no entry for this number. Check the number on the organisation record, then refresh.';
const NOT_SET_UP_WORDS = 'This register is not set up. Ask whoever runs this service to set it up.';
const CANNOT_REFRESH_WORDS =
  'This register is not set up, so these details cannot be refreshed. Ask whoever runs this service to set it up.';
const NEVER_LOOKED_UP_WORDS =
  'The organisation record has a number for this register, and nobody has looked it up yet.';
const STILL_WAITING = 'The refresh is taking longer than expected. Check again in a few minutes.';
const UNEXPECTED = 'Something went wrong. Try again.';

/** What a refresh is asked about: a register, and when it was last looked up. */
interface Asked {
  registry: Registry;
  fetchedAt: string | null;
}

interface Waiting {
  registry: Registry;
  /** The fetched time when the refresh was asked for, which changes when it is done. */
  since: string | null;
  polls: number;
}

/**
 * One officer or trustee. A sanctions match on an officer can only be decided
 * as not a match until the officer is linked to the person they are, so a
 * member who may link does it here, after checking the person in the records.
 */
function OfficerItem({
  officer,
  onLinked,
}: {
  officer: LookupOfficer;
  onLinked: (officer: LookupOfficer) => void;
}) {
  const canLink = useCan('assure.lookup.link');
  const readsCrm = useCan('crm.records.read');
  const [linking, setLinking] = useState(false);
  const [chosen, setChosen] = useState<Found | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);

  async function link(person: Found) {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      onLinked(await linkOfficer(officer.id, person.id));
      setLinking(false);
      setChosen(null);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="flex flex-col gap-2">
      <span>
        {officer.name} <span className="text-muted">({officerRoleWords[officer.role]})</span>
        {officer.personId !== null && (
          <>
            {' '}
            <Tag tone="success">Linked to a person</Tag>{' '}
            {readsCrm && (
              <Link to={`/crm/people/${officer.personId}`}>
                Open the record <span className="sr-only">{`for ${officer.name}`}</span>
              </Link>
            )}
          </>
        )}
      </span>
      {officer.personId === null && canLink && !linking && (
        <div>
          <Button
            onClick={() => {
              setLinking(true);
            }}
          >
            Link to a person <span className="sr-only">{`: ${officer.name}`}</span>
          </Button>
        </div>
      )}
      {linking && (
        <div className="flex w-full max-w-prose flex-col gap-2 rounded-lg border border-divider p-3">
          <RecordPicker
            label={`Who is ${officer.name}?`}
            hint="Search your records by name. Check it is the same person before you link them: a link lets a sanctions match on this officer be decided against them."
            module="party"
            kind="party.person"
            onPick={setChosen}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              aria-disabled={chosen === null || pending || undefined}
              onClick={() => {
                if (chosen === null) {
                  setProblem('Choose the person this officer is.');
                  return;
                }
                void link(chosen);
              }}
            >
              {chosen === null ? 'Link' : `Link to ${chosen.label}`}
            </Button>
            <Button
              onClick={() => {
                setLinking(false);
                setChosen(null);
                setProblem('');
              }}
            >
              Cancel
            </Button>
          </div>
          <p role="alert" className="text-danger empty:hidden">
            {problem}
          </p>
        </div>
      )}
    </li>
  );
}

function Officers({ snapshot }: { snapshot: LookupSnapshot }) {
  const [officers, setOfficers] = useState<readonly LookupOfficer[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const label = registryWords[snapshot.registry];
  const total = snapshot.details?.officerCount ?? 0;
  const count = total === 1 ? '1 officer or trustee' : `${String(total)} officers and trustees`;

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        aria-expanded={officers !== null}
        aria-label={`Show ${count} from ${label}`}
        aria-disabled={officers !== null || undefined}
        onClick={() => {
          if (officers !== null) return;
          setFailed(null);
          loadOfficers(snapshot.id).then(
            (list) => {
              setOfficers(list.officers);
            },
            (error: unknown) => {
              setFailed(asProblem(error)?.detail ?? UNEXPECTED);
            },
          );
        }}
      >
        {`Show ${count}`}
      </Button>
      <div role="status" className="w-full">
        {officers !== null &&
          (officers.length === 0 ? (
            <p className="text-muted">The register lists no officers or trustees.</p>
          ) : (
            <ul className="flex flex-col gap-1" aria-label={`Officers and trustees from ${label}`}>
              {officers.map((officer) => (
                <OfficerItem
                  key={officer.id}
                  officer={officer}
                  onLinked={(linked) => {
                    setOfficers(officers.map((other) => (other.id === linked.id ? linked : other)));
                  }}
                />
              ))}
            </ul>
          ))}
      </div>
      {failed !== null && (
        <p role="alert" className="text-danger">
          {failed}
        </p>
      )}
    </div>
  );
}

function Details({ snapshot }: { snapshot: LookupSnapshot }) {
  const { details } = snapshot;
  if (details === null) return <p>{NOT_FOUND_WORDS}</p>;
  const { registeredAddress: address, accounts } = details;
  return (
    <SummaryList
      items={[
        { term: 'Registered name', value: details.registeredName },
        { term: 'Number', value: snapshot.identifier },
        { term: 'Status', value: statusWords[details.status] },
        {
          term: 'Registered on',
          value: details.registeredOn === null ? 'Not given' : formatDay(details.registeredOn),
        },
        ...(details.removedOn === null
          ? []
          : [{ term: 'Removed on', value: formatDay(details.removedOn) }]),
        {
          term: 'Registered address',
          value:
            address === null
              ? snapshot.downloadedOn === null
                ? 'Not given'
                : 'Not copied from this register, because it can be a trustee’s home'
              : [
                  address.line1,
                  address.line2,
                  address.town,
                  address.postcode,
                  countryName(address.countryCode),
                ]
                  .filter((line) => line !== null)
                  .map((line, index) => (
                    <span key={index} className="block">
                      {line}
                    </span>
                  )),
        },
        {
          term: 'Latest accounts',
          value:
            accounts === null
              ? 'None filed'
              : [
                  `Year ending ${formatDay(accounts.periodEnd)}`,
                  accounts.income && `income ${formatMoney(accounts.income)}`,
                  accounts.expenditure && `spending ${formatMoney(accounts.expenditure)}`,
                ]
                  .filter(Boolean)
                  .join(', '),
        },
        ...(details.accountsOverdue === null
          ? []
          : [{ term: 'Accounts overdue', value: details.accountsOverdue ? 'Yes' : 'No' }]),
      ]}
    />
  );
}

function Source({
  snapshot,
  waiting,
  canRefresh,
  notSetUp,
  onRefresh,
}: {
  snapshot: LookupSnapshot;
  waiting: boolean;
  canRefresh: boolean;
  /** The register cannot be reached from this service, so the copy shown cannot be refreshed. */
  notSetUp: boolean;
  onRefresh: () => void;
}) {
  const label = registryWords[snapshot.registry];
  const stale = isStale(snapshot.fetchedAt);
  const credit = registryCredit(
    snapshot.registry,
    (snapshot.downloadedOn ?? snapshot.fetchedAt).slice(0, 4),
  );
  return (
    <section aria-labelledby={`registry-${snapshot.id}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`registry-${snapshot.id}`} className="text-body font-semibold">
          {label}
        </h3>
        {stale && <Tag tone="warning">Out of date</Tag>}
      </div>
      <p className="text-muted">
        {snapshot.downloadedOn === null
          ? `From the ${label} register. Fetched ${formatMoment(snapshot.fetchedAt)}.`
          : `From the ${label} register as downloaded on ${formatDay(snapshot.downloadedOn)}. Looked up ${formatMoment(snapshot.fetchedAt)}.`}
        {stale && ' This is more than 30 days old.'}
      </p>
      <Details snapshot={snapshot} />
      {snapshot.details !== null && snapshot.details.officerCount > 0 && (
        <Officers snapshot={snapshot} />
      )}
      {snapshot.details?.officerCount === 0 &&
        snapshot.downloadedOn === null &&
        officersGone(snapshot.fetchedAt) && (
          <p className="text-muted">
            Officers’ and trustees’ names are deleted 12 months after a lookup, so this copy has
            none and sanctions screening cannot check them. Refreshing the registry details brings
            them back.
          </p>
        )}
      {credit !== null && <p className="text-sm text-muted">{credit}</p>}
      {notSetUp && <p className="text-muted">{CANNOT_REFRESH_WORDS}</p>}
      {canRefresh && !notSetUp && (
        <div>
          <Button
            aria-label={`Refresh registry details from ${label}`}
            aria-disabled={waiting || undefined}
            onClick={onRefresh}
          >
            Refresh registry details
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * What each register says about one organisation, where it came from and
 * when it was fetched. It reads and refreshes only: it never links, verifies
 * or changes an identifier or a party. Mount it with an organisation's id.
 */
export function RegistryPanel({ organisationId }: { organisationId: string }) {
  const { state, retry } = useLoad(loadLookups, organisationId);
  const canRefresh = useCan('assure.lookup.run');
  const [latest, setLatest] = useState<OrganisationLookups | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const retryKey = useRef<{ registry: Registry; key: string } | null>(null);

  useEffect(() => {
    if (waiting === null) return;
    let current = true;
    const timer = setTimeout(() => {
      loadLookups(organisationId).then(
        (next) => {
          if (!current) return;
          setLatest(next);
          const fetched = next.snapshots.find(({ registry }) => registry === waiting.registry);
          if (fetched !== undefined && fetched.fetchedAt !== waiting.since) {
            setWaiting(null);
            setSaid(`${registryWords[waiting.registry]} details are up to date.`);
          } else if (waiting.polls + 1 >= POLL_LIMIT) {
            setWaiting(null);
            setSaid(STILL_WAITING);
          } else {
            setWaiting({ ...waiting, polls: waiting.polls + 1 });
          }
        },
        (error: unknown) => {
          if (!current) return;
          setWaiting(null);
          setProblem(asProblem(error)?.detail ?? UNEXPECTED);
        },
      );
    }, POLL_INTERVAL_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [waiting, organisationId]);

  async function refresh({ registry, fetchedAt }: Asked) {
    if (busy.current || waiting !== null) return;
    busy.current = true;
    setProblem(null);
    const key = retryKey.current?.registry === registry ? retryKey.current.key : undefined;
    try {
      await refreshLookup(organisationId, registry, key);
      retryKey.current = null;
      setSaid(`Lookup started for ${registryWords[registry]}. This can take a minute.`);
      setWaiting({ registry, since: fetchedAt, polls: 0 });
    } catch (error) {
      const failure = asProblem(error);
      const sent = (error as { idempotencyKey?: string | null }).idempotencyKey;
      retryKey.current = typeof sent === 'string' ? { registry, key: sent } : null;
      setProblem(failure?.detail ?? UNEXPECTED);
    } finally {
      busy.current = false;
    }
  }

  return (
    <Panel title="Registry details">
      <WhenLoaded state={state} label="Loading registry details" retry={retry}>
        {(first) => {
          const { snapshots, neverLookedUp, notSetUp } = latest ?? first;
          // A register with a copy on file is shown once, by that copy, not again below it.
          const notShown = (registry: LookupSnapshot['registry']) =>
            !snapshots.some((snapshot) => snapshot.registry === registry);
          return (
            // The panel's own text is body size, as the panels beside it are.
            <div className="flex flex-col gap-4 text-body">
              <p role="status" aria-live="polite" className="text-muted empty:hidden">
                {said}
              </p>
              {problem !== null && (
                <div role="alert">
                  <Notice tone="danger" title="The registry details were not refreshed">
                    {problem}
                  </Notice>
                </div>
              )}
              {snapshots.length + neverLookedUp.length + notSetUp.length === 0 && (
                <p>
                  No registry details have been fetched. Add a charity or company number to the
                  organisation record, and the details appear here.
                </p>
              )}
              {snapshots.map((snapshot) => (
                <Source
                  key={snapshot.id}
                  snapshot={snapshot}
                  waiting={waiting !== null}
                  canRefresh={canRefresh}
                  notSetUp={notSetUp.includes(snapshot.registry)}
                  onRefresh={() => void refresh(snapshot)}
                />
              ))}
              {neverLookedUp.filter(notShown).map((registry) => (
                <section
                  key={registry}
                  aria-labelledby={`registry-${registry}`}
                  className="flex flex-col gap-3"
                >
                  <h3 id={`registry-${registry}`} className="text-body font-semibold">
                    {registryWords[registry]}
                  </h3>
                  <p className="text-muted">{NEVER_LOOKED_UP_WORDS}</p>
                  {canRefresh && (
                    <div>
                      <Button
                        aria-label={`Look up on the ${registryWords[registry]} register`}
                        aria-disabled={waiting !== null || undefined}
                        onClick={() => void refresh({ registry, fetchedAt: null })}
                      >
                        Look up
                      </Button>
                    </div>
                  )}
                </section>
              ))}
              {notSetUp.filter(notShown).map((registry) => (
                <section key={registry} aria-labelledby={`registry-${registry}`}>
                  <h3 id={`registry-${registry}`} className="text-body font-semibold">
                    {registryWords[registry]}
                  </h3>
                  <p className="text-muted">{NOT_SET_UP_WORDS}</p>
                </section>
              ))}
            </div>
          );
        }}
      </WhenLoaded>
    </Panel>
  );
}
