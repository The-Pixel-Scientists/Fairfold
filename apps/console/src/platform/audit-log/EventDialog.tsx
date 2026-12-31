// SPDX-License-Identifier: AGPL-3.0-or-later

import { auditActionLabel } from '@pixel-scientists/domain/platform/audit-log';
import type { AuditEvent } from '@pixel-scientists/domain/platform/audit-log';
import { Button, Dialog, SummaryList } from '@pixel-scientists/ui';

import {
  actorName,
  entityLabel,
  entityModule,
  eventCurrency,
  fieldLabel,
  formatWhen,
  valueText,
} from './words.ts';

type Change = AuditEvent['changes'][string];

function Side({
  name,
  field,
  currency,
  change,
  side,
}: {
  name: string;
  field: string;
  currency: string | undefined;
  change: Change;
  side: 'before' | 'after';
}) {
  const value = change[side];
  return (
    <div>
      <dt className="text-sm font-medium text-muted">{name}</dt>
      <dd className="break-words">
        {value === undefined ? (
          <span className="text-muted">Not recorded</span>
        ) : (
          valueText(value, field, currency)
        )}
      </dd>
    </div>
  );
}

/** What a list gained and lost. Null when it is not a list on both sides, or only its order changed. */
function listChange({ before, after }: Change) {
  if (!Array.isArray(before) || !Array.isArray(after)) return null;
  const added = after.filter((item) => !before.includes(item));
  const taken = before.filter((item) => !after.includes(item));
  return added.length + taken.length === 0 ? null : { added, taken };
}

/** Long lists are compared for the reader: two of 76 codes hide the one that changed (#1157). */
function Values({
  field,
  currency,
  change,
}: {
  field: string;
  currency: string | undefined;
  change: Change;
}) {
  const of = { field, currency };
  const list = listChange(change);
  return (
    <dl className="grid gap-x-4 gap-y-1 text-body sm:grid-cols-2">
      {list === null ? (
        <>
          <Side name="Before" {...of} change={change} side="before" />
          <Side name="After" {...of} change={change} side="after" />
        </>
      ) : (
        <>
          <Side name="Added" {...of} change={{ after: list.added }} side="after" />
          <Side name="Taken away" {...of} change={{ after: list.taken }} side="after" />
        </>
      )}
    </dl>
  );
}

function Changes({ changes }: { changes: AuditEvent['changes'] }) {
  const fields = Object.entries(changes);
  const currency = eventCurrency(changes);
  if (fields.length === 0) {
    return <p className="text-body text-muted">The log holds no details of what changed.</p>;
  }
  return (
    <ul aria-label="Changed fields" className="flex flex-col divide-y divide-divider">
      {fields.map(([id, change]) => (
        <li key={id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
          <p className="text-body font-medium text-ink">
            {fieldLabel(id)}
            <span className="block font-mono text-xs font-normal break-all text-muted">{id}</span>
          </p>
          {change.before === undefined && change.after === undefined ? (
            <p className="text-body">Changed</p>
          ) : (
            <Values field={id} currency={currency} change={change} />
          )}
        </li>
      ))}
    </ul>
  );
}

interface EventDialogProps {
  /** The event to show; null keeps the dialog closed. */
  event: AuditEvent | null;
  zone: string | null;
  onClose: () => void;
}

/** One event: when, what, who, and the fields it changed. */
export function EventDialog({ event, zone, onClose }: EventDialogProps) {
  return (
    <Dialog
      wide
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={event === null ? 'Event' : auditActionLabel(event.action)}
      actions={
        <Button variant="primary" data-autofocus onClick={onClose}>
          Close
        </Button>
      }
    >
      {event !== null && (
        <>
          <SummaryList
            items={[
              { term: 'When', value: formatWhen(event.occurredAt, zone ?? undefined) },
              { term: 'Who', value: actorName(event.actor) },
              {
                term: 'Record',
                value: `${entityLabel(event.entityType)} (${entityModule(event.entityType)})`,
              },
              ...(event.entityName === undefined
                ? []
                : [{ term: 'About', value: event.entityName }]),
              {
                term: 'Record ID',
                value: <span className="font-mono text-sm break-all">{event.entityId}</span>,
              },
              {
                term: 'Event ID',
                value: <span className="font-mono text-sm break-all">{event.id}</span>,
              },
            ]}
          />
          <h3 className="text-body font-semibold text-ink">What changed</h3>
          <Changes changes={event.changes} />
        </>
      )}
    </Dialog>
  );
}
