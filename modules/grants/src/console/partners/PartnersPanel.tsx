// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The lead organisation and partners on an application or grant (#195):
// who leads, how much of the grant the partners share, and each partner
// with its role, contact and note. Staff who can triage add, change and
// remove partners here.

import { call } from '@pixel-scientists/domain/api';
import type { Currency } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  CurrencyInput,
  FormField,
  LongText,
  Meter,
  Panel,
  RadioGroup,
  Select,
  Tag,
  Textarea,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addPartner, changePartner, removePartner } from '../../contracts/index.ts';
import type { Partner, PartnerList, PartnerRole } from '../../contracts/index.ts';
import { pounds } from '../finance/drafts.ts';
import { PartyPicker } from './PartyPicker.tsx';
import type { Found } from './PartyPicker.tsx';
import { loadPartners, partnerRoleKeys, usePartnerRoleWord } from './words.ts';

/** Pence from what CurrencyInput gives, or null where nothing usable was typed. */
function toMinor(value: unknown): number | null {
  if (typeof value === 'object' && value !== null && 'amountMinor' in value) {
    const minor = value.amountMinor;
    return typeof minor === 'number' ? minor : null;
  }
  return null;
}

const money = (minor: number | null, currency: Currency) =>
  minor === null ? null : { amountMinor: minor, currency };

const nameOf = (partner: Partner) =>
  partner.organisation === null
    ? partner.person?.name || 'A person whose name is gone'
    : partner.organisation.name || 'An organisation whose name is gone';

function RoleSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PartnerRole;
  onChange: (role: PartnerRole) => void;
}) {
  const roleWord = usePartnerRoleWord();
  return (
    <FormField id={id} label="Role">
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value as PartnerRole);
        }}
      >
        {partnerRoleKeys.map((key) => (
          <option key={key} value={key}>
            {roleWord(key)}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function ContactField({
  label,
  chosen,
  onChange,
}: {
  label: string;
  chosen: Found | null;
  onChange: (person: Found | null) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {chosen === null ? (
        <PartyPicker
          label={label}
          hint="Search CRM for a person by name. Choose from the results."
          kind="party.person"
          onPick={onChange}
        />
      ) : (
        <p className="flex flex-wrap items-center gap-3 text-body">
          <span>
            {label}: <strong className="font-medium">{chosen.label}</strong>
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            Choose someone else
          </Button>
        </p>
      )}
    </div>
  );
}

type Save = (list: PartnerList) => void;

function useSaving(onSaved: Save) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = (request: Promise<PartnerList>) => {
    setBusy(true);
    setProblem('');
    request
      .then((list) => {
        setBusy(false);
        onSaved(list);
      })
      .catch((error: unknown) => {
        setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
        setBusy(false);
      });
  };
  return { busy, problem, run };
}

function Problem({ text }: { text: string }) {
  return text === '' ? null : (
    <p role="alert" className="text-body text-danger">
      {text}
    </p>
  );
}

function AddForm({
  submissionId,
  currency,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  currency: Currency;
  onSaved: Save;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<'organisation' | 'person'>('organisation');
  const [organisation, setOrganisation] = useState<Found | null>(null);
  const [person, setPerson] = useState<Found | null>(null);
  const [role, setRole] = useState<PartnerRole>('delivery_partner');
  const [share, setShare] = useState<unknown>(null);
  const [note, setNote] = useState('');
  const { busy, problem, run } = useSaving(onSaved);
  const [missing, setMissing] = useState('');
  return (
    <form
      className="flex flex-col gap-4"
      aria-label="Add a partner"
      onSubmit={(event) => {
        event.preventDefault();
        const chosen = kind === 'organisation' ? organisation : person;
        if (chosen === null) {
          setMissing(kind === 'organisation' ? 'Choose an organisation.' : 'Choose a person.');
          return;
        }
        setMissing('');
        run(
          call(addPartner, {
            params: { submissionId },
            body: {
              role,
              organisationId: organisation?.id ?? null,
              personId: person?.id ?? null,
              shareMinor: toMinor(share),
              note,
            },
          }),
        );
      }}
    >
      <Problem text={missing || problem} />
      <RadioGroup
        legend="The partner is"
        name="partner-kind"
        id="partner-kind"
        value={kind}
        onValueChange={(value) => {
          setKind(value === 'person' ? 'person' : 'organisation');
          setOrganisation(null);
          setPerson(null);
        }}
        options={[
          { value: 'organisation', label: 'An organisation' },
          { value: 'person', label: 'A person on their own' },
        ]}
      />
      {kind === 'organisation' &&
        (organisation === null ? (
          <PartyPicker
            label="Organisation"
            hint="Search CRM for an organisation by name. Choose from the results."
            kind="party.organisation"
            onPick={setOrganisation}
          />
        ) : (
          <p className="flex flex-wrap items-center gap-3 text-body">
            <span>
              Organisation: <strong className="font-medium">{organisation.label}</strong>
            </span>
            <Button
              variant="quiet"
              onClick={() => {
                setOrganisation(null);
              }}
            >
              Choose another
            </Button>
          </p>
        ))}
      <ContactField
        label={kind === 'organisation' ? 'Contact (optional)' : 'Person'}
        chosen={person}
        onChange={setPerson}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <RoleSelect id="partner-role" value={role} onChange={setRole} />
        <FormField id="partner-share" label="Share of the grant" optional>
          <CurrencyInput value={share} onChange={setShare} currency={currency} />
        </FormField>
      </div>
      <FormField id="partner-note" label="Note" optional hint="What the partner does.">
        <Textarea
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Add the partner
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ChangeForm({
  submissionId,
  partner,
  currency,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  partner: Partner;
  currency: Currency;
  onSaved: Save;
  onCancel: () => void;
}) {
  const [person, setPerson] = useState<Found | null>(
    partner.person === null ? null : { id: partner.person.id, label: partner.person.name },
  );
  const [role, setRole] = useState<PartnerRole>(
    partnerRoleKeys.find((key) => key === partner.role) ?? 'collaborator',
  );
  const [share, setShare] = useState<unknown>(money(partner.shareMinor, currency));
  const [note, setNote] = useState(partner.note);
  const [confirming, setConfirming] = useState(false);
  const { busy, problem, run } = useSaving(onSaved);
  const opened = useOpened(partner);
  const params = { submissionId, partnerId: partner.id };
  return (
    <form
      className="flex flex-col gap-4"
      aria-label={`Change ${nameOf(partner)}`}
      onSubmit={(event) => {
        event.preventDefault();
        const body = { role, personId: person?.id ?? null, shareMinor: toMinor(share), note };
        run(opened((options) => call(changePartner, { params, body }, options)));
      }}
    >
      <Problem text={problem} />
      {partner.organisation !== null && (
        <ContactField label="Contact (optional)" chosen={person} onChange={setPerson} />
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <RoleSelect id={`partner-role-${partner.id}`} value={role} onChange={setRole} />
        <FormField id={`partner-share-${partner.id}`} label="Share of the grant" optional>
          <CurrencyInput value={share} onChange={setShare} currency={currency} />
        </FormField>
      </div>
      <FormField id={`partner-note-${partner.id}`} label="Note" optional>
        <Textarea
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Save changes
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        {confirming ? (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              run(call(removePartner, { params }));
            }}
          >
            Yes, remove {nameOf(partner)}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setConfirming(true);
            }}
          >
            Remove partner
          </Button>
        )}
      </div>
    </form>
  );
}

function PartnerItem({ partner, currency }: { partner: Partner; currency: Currency }) {
  const roleWord = usePartnerRoleWord();
  const name = nameOf(partner);
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <strong className="font-medium">{name}</strong>
        <Tag tone="info">{roleWord(partner.role)}</Tag>
        {partner.organisation?.current === false && <Tag tone="neutral">Merged or erased</Tag>}
      </span>
      {partner.organisation !== null && partner.person !== null && (
        <span className="text-sm text-muted">Contact: {partner.person.name || 'Name gone'}</span>
      )}
      {partner.shareMinor !== null && (
        <span className="text-sm">Share: {pounds(partner.shareMinor, currency)}</span>
      )}
      {partner.note !== '' && (
        <LongText as="span" lines={3} label="the note" className="text-body">
          {partner.note}
        </LongText>
      )}
    </span>
  );
}

function PartnersView({ submissionId, initial }: { submissionId: string; initial: PartnerList }) {
  const canChange = useCan('grants.applications.triage');
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const saved = (next: PartnerList) => {
    setList(next);
    setAdding(false);
    setEditing(null);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body wrap-anywhere">
        Led by{' '}
        <strong className="font-medium">{list.lead.name || 'the applying organisation'}</strong>
        {list.partners.length === 0
          ? ', with no partners recorded.'
          : ` with ${String(list.partners.length)} partner${list.partners.length === 1 ? '' : 's'}.`}
      </p>
      {list.sharedMinor > 0 && list.awardMinor !== null && (
        <Meter
          label="Shared with partners"
          value={Math.min(list.sharedMinor, list.awardMinor)}
          max={Math.max(list.awardMinor, 1)}
          valueText={`${pounds(list.sharedMinor, list.currency)} of ${pounds(list.awardMinor, list.currency)}`}
          tone={list.sharedMinor > list.awardMinor ? 'danger' : 'accent'}
        />
      )}
      {list.partners.length > 0 && (
        <ul className="flex flex-col divide-y divide-divider">
          {list.partners.map((partner) => (
            <li key={partner.id} className="flex flex-col gap-3 py-3">
              {editing === partner.id ? (
                <ChangeForm
                  submissionId={submissionId}
                  partner={partner}
                  currency={list.currency}
                  onSaved={saved}
                  onCancel={() => {
                    setEditing(null);
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <PartnerItem partner={partner} currency={list.currency} />
                  {canChange && (
                    <Button
                      variant="secondary"
                      aria-label={`Change ${nameOf(partner)}`}
                      onClick={() => {
                        setEditing(partner.id);
                        setAdding(false);
                      }}
                    >
                      Change
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canChange &&
        (adding ? (
          <AddForm
            submissionId={submissionId}
            currency={list.currency}
            onSaved={saved}
            onCancel={() => {
              setAdding(false);
            }}
          />
        ) : (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setAdding(true);
                setEditing(null);
              }}
            >
              Add a partner
            </Button>
          </div>
        ))}
    </div>
  );
}

/** The lead and partners on an application or grant. */
export function PartnersPanel({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadPartners, submissionId);
  return (
    <Panel title="Partners">
      <WhenLoaded state={state} label="Loading the partners" retry={retry}>
        {(list) => <PartnersView submissionId={submissionId} initial={list} />}
      </WhenLoaded>
    </Panel>
  );
}
