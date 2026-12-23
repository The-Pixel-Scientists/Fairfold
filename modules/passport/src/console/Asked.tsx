// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a request asks for: the sections and the documents. A new request
// and a saved set of questions are filled in with the same boxes, and a
// request shows them as one list.

import {
  Button,
  Checkbox,
  CheckboxGroup,
  FormField,
  Input,
  SummaryList,
} from '@pixel-scientists/ui';
import { useId, useState } from 'react';

import { defaultDocumentKinds, profileSections } from '../contracts/index.ts';
import type { AskedDocument, ProfileSection } from '../contracts/index.ts';
import { sectionWords } from './words.ts';

export interface Asked {
  readonly sections: readonly ProfileSection[];
  readonly documents: readonly AskedDocument[];
}

export const asksNothing: Asked = { sections: [], documents: [] };

type Need = 'needed' | 'wanted';

export function AskedFields({
  value,
  onChange,
  errorFor,
}: {
  value: Asked;
  onChange: (asked: Asked) => void;
  errorFor: (field: string) => string | undefined;
}) {
  const otherId = useId();
  const [other, setOther] = useState('');
  const { documents } = value;
  const own = documents.filter(({ code }) => code === null);
  const put = (next: readonly AskedDocument[]) => {
    onChange({ ...value, documents: next });
  };
  const same = (a: AskedDocument, b: AskedDocument) => a.code === b.code && a.name === b.name;
  const mark = (document: AskedDocument, need: Need) => {
    put(
      documents.map((asked) =>
        same(asked, document) ? { ...asked, needed: need === 'needed' } : asked,
      ),
    );
  };
  const add = () => {
    const name = other.trim();
    if (name === '' || own.some((asked) => asked.name === name)) return;
    put([...documents, { code: null, name, needed: true }]);
    setOther('');
  };
  return (
    <>
      <CheckboxGroup
        legend="Parts of their profile"
        name="sections"
        id="sections"
        hint="Ask only for what your decision needs. They can leave any of it out."
        values={value.sections}
        onValuesChange={(chosen) => {
          onChange({
            ...value,
            sections: profileSections.filter((section) => chosen.includes(section)),
          });
        }}
        options={profileSections.map((section) => ({
          value: section,
          label: sectionWords[section],
        }))}
        error={errorFor('sections')}
      />
      <CheckboxGroup
        legend="Documents"
        name="documents"
        id="documents"
        values={documents.flatMap(({ code }) => (code === null ? [] : [code]))}
        onValuesChange={(chosen) => {
          put([
            ...defaultDocumentKinds
              .filter(({ code }) => chosen.includes(code))
              .map(
                ({ code, name }) =>
                  documents.find((asked) => asked.code === code) ?? { code, name, needed: true },
              ),
            ...own,
          ]);
        }}
        options={defaultDocumentKinds.map(({ code, name }) => ({ value: code, label: name }))}
        error={errorFor('documents')}
      />
      <div className="flex flex-wrap items-end gap-3">
        <FormField
          id={otherId}
          label="Another document"
          hint="Name it as you want them to see it."
          optional
        >
          <Input
            value={other}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => {
              setOther(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button onClick={add}>Add document</Button>
      </div>
      {documents.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-body font-medium text-ink">
            Which ones do you need? They must send these, or say they do not have them.
          </legend>
          <ul className="flex flex-col gap-2">
            {documents.map((document) => (
              <li
                key={document.code ?? `own ${document.name}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1"
              >
                <Checkbox
                  label={document.name}
                  checked={document.needed}
                  onCheckedChange={(needed) => {
                    mark(document, needed ? 'needed' : 'wanted');
                  }}
                />
                {document.code === null && (
                  <button
                    type="button"
                    className="text-link underline underline-offset-4"
                    onClick={() => {
                      put(documents.filter((asked) => !same(asked, document)));
                    }}
                  >
                    Remove <span className="sr-only">{document.name}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </>
  );
}

const list = (words: readonly string[]) =>
  words.length === 0 ? (
    'None'
  ) : (
    <ul className="flex flex-col gap-1">
      {words.map((word) => (
        <li key={word}>{word}</li>
      ))}
    </ul>
  );

export function AskedList({ asked }: { asked: Asked }) {
  return (
    <SummaryList
      items={[
        {
          term: 'Parts of their profile',
          value: list(asked.sections.map((section) => sectionWords[section])),
        },
        {
          term: 'Documents',
          value: list(
            asked.documents.map(({ name, needed }) =>
              needed ? name : `${name} (if they have it)`,
            ),
          ),
        },
      ]}
    />
  );
}
