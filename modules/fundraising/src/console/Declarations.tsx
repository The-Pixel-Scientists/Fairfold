// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  DateField,
  FormDialog,
  LinkButton,
  LongText,
  Nothing,
  Panel,
  Tag,
  useSubmit,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { declarationWayLabels } from '../contracts/index.ts';
import type { Declaration } from '../contracts/index.ts';
import { IDENTITY_FIELDS, IdentityFields, identityOf } from './Identity.tsx';
import type { Identity } from './Identity.tsx';
import { changeDeclaration, endDeclaration } from './loaders.ts';
import { NEW_DECLARATION_PATH, withQuery } from './paths.ts';
import { formatDate } from './words.ts';

const covers = (declaration: Declaration): string => {
  if (declaration.fromOn === null) return 'One gift';
  return declaration.endedOn === null
    ? `Every gift from ${formatDate(declaration.fromOn)}`
    : `Gifts from ${formatDate(declaration.fromOn)} until it ended on ${formatDate(declaration.endedOn)}`;
};

interface DialogProps {
  declaration: Declaration;
  onClose: () => void;
  onSaved: () => void;
}

function ChangeDialog({
  declaration,
  person,
  onClose,
  onSaved,
}: DialogProps & { person: Identity }) {
  const [identity, setIdentity] = useState(person);
  const [confirmedOn, setConfirmedOn] = useState(declaration.confirmedOn);
  const opened = useOpened(declaration);
  const form = useSubmit([...IDENTITY_FIELDS, 'confirmedOn'], async () => {
    await opened((options) =>
      changeDeclaration(declaration.id, { ...identityOf(identity), confirmedOn }, options),
    );
    onSaved();
  });
  return (
    <FormDialog
      title="Put this declaration right"
      description="For a donor who moved, a name that was wrong, or a spoken declaration you have confirmed. What was already sent to HMRC stays as it was sent."
      submit="Save declaration"
      form={form}
      onClose={onClose}
    >
      {declaration.way === 'spoken' && (
        <DateField
          form={form}
          id="confirmedOn"
          label="Confirmed to them in writing on"
          optional
          hint="A spoken declaration counts once you have written to the donor to confirm it."
          value={confirmedOn}
          onChange={setConfirmedOn}
        />
      )}
      <IdentityFields form={form} value={identity} onChange={setIdentity} />
    </FormDialog>
  );
}

function EndDialog({ declaration, onClose, onSaved }: DialogProps) {
  const today = useTenantToday();
  const [endedOn, setEndedOn] = useState<string | null>(today);
  const form = useSubmit(['endedOn'], async () => {
    await endDeclaration(declaration.id, endedOn ?? '');
    onSaved();
  });
  return (
    <FormDialog
      title="End this declaration"
      description="For a donor who told you to stop, or who no longer pays enough tax. Gifts from this day on are not covered. Those before it still are."
      submit="End declaration"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <DateField
        form={form}
        id="endedOn"
        label="First day it no longer covers"
        value={endedOn}
        onChange={setEndedOn}
      />
    </FormDialog>
  );
}

/** A donor's Gift Aid declarations, the words they agreed to, and the way to put one right or end it. */
export function Declarations({
  donorId,
  declarations,
  editable,
  onSaved,
}: {
  donorId: string;
  declarations: readonly Declaration[];
  editable: boolean;
  onSaved: (said: string) => void;
}) {
  const [open, setOpen] = useState<{ what: 'change' | 'end'; declaration: Declaration } | null>(
    null,
  );
  const columns: readonly Column<Declaration>[] = [
    {
      key: 'given',
      header: 'Given',
      rowHeader: true,
      cell: (row) => (
        <>
          {formatDate(row.givenOn)}
          <span className="block text-sm font-normal text-muted">
            {declarationWayLabels[row.way]}
          </span>
        </>
      ),
    },
    {
      key: 'covers',
      header: 'Covers',
      cell: (row) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {covers(row)}
          {row.keepUntil !== null && (
            <span className="block text-sm text-muted">
              Claimed on, so kept until {formatDate(row.keepUntil)}
            </span>
          )}
          {row.way === 'spoken' &&
            (row.confirmedOn === null ? (
              <span className="mt-1 block">
                <Tag tone="warning">To confirm in writing</Tag>
              </span>
            ) : (
              <span className="block text-sm text-muted">
                Confirmed in writing on {formatDate(row.confirmedOn)}
              </span>
            ))}
        </span>
      ),
    },
    {
      key: 'who',
      header: 'Name and address given',
      cell: ({ person }) =>
        person === null ? (
          <span className="text-muted">Removed when its time was up</span>
        ) : (
          <span className="block min-w-40 wrap-anywhere whitespace-normal">
            {[person.title, person.firstName, person.lastName].filter(Boolean).join(' ')}
            <span className="block text-sm text-muted">
              {[person.house, person.address, person.postcode].filter(Boolean).join(', ')}
              {person.overseas && ' (outside the United Kingdom)'}
            </span>
          </span>
        ),
    },
    {
      key: 'wording',
      header: 'What they agreed to',
      cell: (row) => (
        <span className="block max-w-prose min-w-48 text-sm wrap-anywhere whitespace-normal">
          <LongText label="what they agreed to">{row.wording}</LongText>
        </span>
      ),
    },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (declaration: Declaration) =>
              declaration.person !== null && (
                <span className="flex flex-col items-start gap-1">
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen({ what: 'change', declaration });
                    }}
                  >
                    Put right
                    <span className="sr-only">
                      {' '}
                      the declaration given on {formatDate(declaration.givenOn)}
                    </span>
                  </Button>
                  {declaration.endedOn === null && (
                    <Button
                      variant="dangerOutline"
                      onClick={() => {
                        setOpen({ what: 'end', declaration });
                      }}
                    >
                      End
                      <span className="sr-only">
                        {' '}
                        the declaration given on {formatDate(declaration.givenOn)}
                      </span>
                    </Button>
                  )}
                </span>
              ),
          },
        ]
      : []),
  ];
  const dialog = {
    onClose: () => {
      setOpen(null);
    },
    onSaved: () => {
      onSaved(open?.what === 'end' ? 'Declaration ended.' : 'Declaration saved.');
      setOpen(null);
    },
  };
  return (
    <Panel
      title="Gift Aid declarations"
      actions={
        editable && (
          <LinkButton to={withQuery(NEW_DECLARATION_PATH, { donor: donorId })}>
            Record a declaration
          </LinkButton>
        )
      }
    >
      <DataTable
        caption="Gift Aid declarations, latest first"
        captionHidden
        columns={columns}
        rows={declarations}
        rowKey={(row) => row.id}
        empty={<Nothing>None yet. Gift Aid cannot be claimed on their gifts without one.</Nothing>}
      />
      {open?.what === 'end' && <EndDialog declaration={open.declaration} {...dialog} />}
      {open?.what === 'change' && open.declaration.person !== null && (
        <ChangeDialog declaration={open.declaration} person={open.declaration.person} {...dialog} />
      )}
    </Panel>
  );
}
