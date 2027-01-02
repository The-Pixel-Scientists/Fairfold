// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The erasure confirmation: its own page, calm and unhurried. It asks the
// admin to confirm it is them before anything is chosen, so nothing is lost to
// the round trip. One person per request; nothing here erases in bulk.

import {
  erasureReasons,
  erasureRequestSchema,
  keepBases,
  keptByReason,
  readErasurePreview,
  requestErasure,
} from '@pixel-scientists/domain/platform/subject-access';
import type {
  ErasureReason,
  OpenRightsRequest,
  PersonErasurePreview,
} from '@pixel-scientists/domain/platform/subject-access';
import { formatDay } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  ErrorSummary,
  Link,
  LoadingState,
  Notice,
  PageHeader,
  RadioGroup,
  WhenLoaded,
  useLoad,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { callApi } from '../../api.ts';
import { useMay } from '../../shell/onlyWhen.tsx';
import { SettingsLayout } from '../settings/SettingsFrame.tsx';
import { useStepUp } from '../team/useStepUp.tsx';
import type { StepUp } from '../team/useStepUp.tsx';
import { NotFound, useIdParam } from './common.tsx';
import { loadPerson } from './person.ts';
import { LiveGrants } from './LiveGrants.tsx';
import { OtherRecords } from './OtherRecords.tsx';
import { SUBJECT_ACCESS_PATH, erasureStatusPath, personPath } from './paths.ts';

const reasonLabels: Record<ErasureReason, string> = {
  subject_request: 'The person asked for their data to be erased',
  tenant_instruction: 'Your organisation has decided to erase it',
};

const loadPreview = (personId: string) => callApi(readErasurePreview, { params: { personId } });

const consequences = [
  'Their personal data is removed or anonymised in every tool, including tools that are switched off, except what the law says to keep.',
  'Every email kept in CRM that they are in is emptied for everyone, even one they were only copied in on. Emails are kept as they are where the person works, or worked, for you.',
  'Their record is kept but marked as erased.',
  'Applications, scores, decisions and the audit trail are kept, with ids and codes only. No outcome changes.',
  'The erasure is recorded, so restoring a backup does not bring the data back.',
  'It cannot be undone.',
];

const requestKinds: Record<OpenRightsRequest['kind'], string> = {
  access: 'A copy of their data',
  rectification: 'A correction',
  erasure: 'Erasure',
  restriction: 'A limit on how their data is used',
  portability: 'Their data to take elsewhere',
  objection: 'An objection',
  automated_decision: 'A review of an automated decision',
  complaint: 'A complaint',
};

function OpenRequests({ requests }: { requests: readonly OpenRightsRequest[] }) {
  const may = useMay('privacy', 'privacy.requests.manage');
  if (requests.length === 0) return null;
  return (
    <Notice tone="danger" title="They are still waiting for an answer from you">
      <p>
        Answer these first. Once their data is erased you can&apos;t, because there is nothing left
        to send, correct or look into. The erasure is recorded on each request.
      </p>
      <ul className="list-disc pl-5">
        {requests.map(({ id, kind, receivedOn, dueOn }) => {
          const words = `${requestKinds[kind]}, asked for on ${formatDay(receivedOn)}`;
          return (
            <li key={id}>
              {may ? <Link to={`/privacy?view=request&id=${id}`}>{words}</Link> : words}
              {dueOn === null ? '' : `, due by ${formatDay(dueOn)}`}
            </li>
          );
        })}
      </ul>
    </Notice>
  );
}

function Kept({ kept }: { kept: PersonErasurePreview['kept'] }) {
  if (kept.length === 0) return null;
  return (
    <Notice tone="info" title="What stays">
      <ul className="list-disc pl-5">
        {keptByReason(kept).map(({ basis, until }) => (
          <li key={basis}>
            {keepBases[basis].label}
            {until === null ? '' : `, until ${formatDay(until)}`}. {keepBases[basis].why} (
            {keepBases[basis].source})
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/** What this person's own records say about an erasure, then the form, unless a legal hold stops it. */
function Before(props: { partyId: string; name: string; stepUp: StepUp }) {
  const { state, retry } = useLoad(loadPreview, props.partyId);
  return (
    <WhenLoaded state={state} label="Checking what they have with you" retry={retry}>
      {({ onHold, kept, openRequests }) => (
        <div className="flex flex-col gap-5">
          <OpenRequests requests={openRequests} />
          <OtherRecords partyId={props.partyId} before="erasure" />
          {onHold && (
            <Notice tone="warning" title="A legal hold stops this erasure">
              <p>
                Nobody can erase this person until the hold is lifted in Data Protection. If they
                asked, tell them you cannot erase their data yet, and why.
              </p>
            </Notice>
          )}
          <Kept kept={kept} />
          {!onHold && <Confirm {...props} />}
        </div>
      )}
    </WhenLoaded>
  );
}

function Confirm({ partyId, name, stepUp }: { partyId: string; name: string; stepUp: StepUp }) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [understood, setUnderstood] = useState(false);
  const form = useSubmit(['reason', 'confirm'], async () => {
    const body = erasureRequestSchema.parse({ partyId, reason, confirm: understood });
    const accepted = await stepUp.run(() => callApi(requestErasure, { body }));
    if (accepted !== null) navigate(erasureStatusPath(accepted.requestId));
  });

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      aria-label={`Erase personal data for ${name}`}
      className="flex flex-col gap-5"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <LiveGrants partyId={partyId} name={name} />
      <Notice tone="warning" title={`What happens when you erase ${name}`}>
        <ul role="list" className="list-disc pl-5">
          {consequences.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Notice>
      <RadioGroup
        legend="Why is this data being erased?"
        name="reason"
        id="reason"
        value={reason}
        onValueChange={setReason}
        error={form.errorFor('reason')}
        options={erasureReasons.map((value) => ({ value, label: reasonLabels[value] }))}
      />
      <Checkbox
        id="confirm"
        label="I understand this cannot be undone"
        checked={understood}
        onCheckedChange={setUnderstood}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="danger"
          disabled={reason === '' || !understood || form.pending}
        >
          Erase personal data for {name}
        </Button>
      </div>
    </form>
  );
}

function Erasure({ partyId }: { partyId: string }) {
  const navigate = useNavigate();
  const stepUp = useStepUp();
  const { state, retry } = useLoad(loadPerson, partyId);
  const [confirmed, setConfirmed] = useState(false);
  const asked = useRef(false);

  // Step-up comes first, as the page opens. Cancelling it goes back to the person.
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void stepUp.ensure().then((done) => {
      if (done) setConfirmed(true);
      else navigate(personPath(partyId));
    });
  }, [stepUp, navigate, partyId]);

  return (
    <SettingsLayout>
      <PageHeader
        title="Erase personal data"
        breadcrumbs={[
          { label: 'Subject access and erasure', to: SUBJECT_ACCESS_PATH },
          { label: 'Erase personal data' },
        ]}
      />
      {confirmed ? (
        <WhenLoaded state={state} label="Loading this person" retry={retry}>
          {(person) =>
            person.status === 'found' ? (
              <Before partyId={partyId} name={person.name} stepUp={stepUp} />
            ) : (
              <NotFound />
            )
          }
        </WhenLoaded>
      ) : (
        <LoadingState
          label="Waiting for you to confirm it is you"
          className="rounded-lg bg-surface"
        />
      )}
      {stepUp.dialog}
    </SettingsLayout>
  );
}

/** The confirmation for erasing one person, naming them and saying what happens. */
export default function ErasurePage() {
  const partyId = useIdParam('partyId');
  return partyId === null ? <NotFound /> : <Erasure partyId={partyId} />;
}
