// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Button, Checkbox, FormField, Input, Link, useLoad, useSubmit } from '@pixel-scientists/ui';
import { ConfirmDialog } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { removeView, saveView } from '../contracts/index.ts';
import type { MapView, SavedView } from '../contracts/index.ts';
import { loadViews } from './loaders.ts';
import { FormDialog, RowButton, Said } from './Page.tsx';
import { MAP_PATH, withChoices } from './paths.ts';
import { naming, topField } from './problems.ts';

function SaveDialog({
  choices,
  onClose,
  onSaved,
}: {
  choices: MapView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const form = useSubmit(
    ['name'],
    naming(topField, async () => {
      const filters = { ...choices };
      delete filters.by;
      await call(saveView, { body: { name, filters, shared } });
      onSaved();
    }),
  );
  return (
    <FormDialog
      title="Save this view"
      description="It keeps the choices you have made, not the figures, so it is up to date whenever you open it."
      submit="Save view"
      form={form}
      onClose={onClose}
    >
      <FormField id="name" label="Name" error={form.errorFor('name')}>
        <Input
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <Checkbox
        label="Show it to everyone who uses the Funding Map here"
        checked={shared}
        onCheckedChange={setShared}
      />
    </FormDialog>
  );
}

/** The views this member can open: their own, and the ones colleagues share. */
export function SavedViews({ choices }: { choices: MapView }) {
  const { state, retry } = useLoad(loadViews);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState<SavedView | null>(null);
  const views = state.status === 'ready' ? state.value.views : [];

  return (
    <section aria-label="Saved views" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {views.length > 0 && <p className="text-body text-muted">Saved views:</p>}
        {views.length > 0 && (
          <ul role="list" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body">
            {views.map((view) => (
              <li key={view.id} className="flex items-center gap-2">
                <Link to={withChoices(MAP_PATH, view.filters)}>{view.name}</Link>
                {!view.isMine && view.by !== null && (
                  <span className="text-sm text-muted">from {view.by}</span>
                )}
                {view.canRemove && (
                  <span className="text-sm">
                    <RowButton
                      variant="dangerOutline"
                      about={view.name}
                      onClick={() => {
                        setNotice('');
                        setRemoving(view);
                      }}
                    >
                      Remove
                    </RowButton>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <Button
          onClick={() => {
            setSaving(true);
          }}
        >
          Save this view
        </Button>
      </div>
      <Said notice={notice} problem="" />
      {removing !== null && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          description={
            removing.shared
              ? 'The view goes from the list of everyone who uses the Funding Map here. The grants it shows stay as they are.'
              : 'The view goes from your list. The grants it shows stay as they are.'
          }
          submit="Remove view"
          tone="danger"
          action={async () => {
            await call(removeView, { params: { viewId: removing.id } });
            setRemoving(null);
            setNotice(`${removing.name} removed.`);
            retry();
          }}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
      {saving && (
        <SaveDialog
          choices={choices}
          onClose={() => {
            setSaving(false);
          }}
          onSaved={() => {
            setSaving(false);
            setNotice('View saved.');
            retry();
          }}
        />
      )}
    </section>
  );
}
