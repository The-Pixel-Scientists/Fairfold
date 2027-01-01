// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { NotFoundPage, PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';

import { ANONYMOUS_RETENTION_MONTHS, getFormRetention } from '../../contracts/index.ts';
import type { FormRetention } from '../../contracts/index.ts';
import { FormsPage, orMissing, useParam } from '../Page.tsx';
import { forgetPage } from '../pages.ts';
import { RETENTION_PATH } from '../paths.ts';
import { Retention } from '../settings/Retention.tsx';
import { monthsWords, respondentWords } from '../words.ts';

const loadForm = (formId: string) => orMissing(call(getFormRetention, { params: { formId } }));

function Box({ form }: { form: FormRetention }) {
  return (
    <Retention
      form={form}
      opened={useOpened(form)}
      onChanged={() => {
        forgetPage('forms:retention');
      }}
    />
  );
}

function Loader({ formId }: { formId: string }) {
  const { state, retry } = useLoad(loadForm, formId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="How long responses are kept" />}
      <WhenLoaded state={state} label="Loading the form" retry={retry}>
        {(form) =>
          form === null ? (
            <NotFoundPage />
          ) : (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'How long responses are kept', to: RETENTION_PATH },
                  { label: form.title },
                ]}
                title={form.title}
                description={
                  form.respondents === 'signed_in'
                    ? `Who can answer: ${respondentWords[form.respondents]}.`
                    : `Who can answer: ${respondentWords[form.respondents]}. A form that takes answers without a sign-in keeps them for ${monthsWords(ANONYMOUS_RETENTION_MONTHS)} at most.`
                }
              />
              <Box form={form} />
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** One form's retention, for someone who may change it. */
export default function RetentionPage() {
  return (
    <FormsPage permission="forms.retention.manage">
      <Loader formId={useParam('formId')} />
    </FormsPage>
  );
}
