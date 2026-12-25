// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  minorOf,
  PageHeader,
  Panel,
  refuse,
  TextField,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { dcaMessages } from '../contracts/index.ts';
import type { BuyingRule } from '../contracts/index.ts';
import { changePurchase, createPurchase, loadPurchaseForm } from './loaders.ts';
import { ActivitiesScreen, ReadOnly, useParam } from './parts.tsx';
import { ACTIVITIES_PATH, BUYING_PATH, purchasePath } from './paths.ts';
import { count } from './words.ts';

/** What a buying rule asks for, in a sentence. */
export const ruleWords = (rule: Pick<BuyingRule, 'quotes' | 'approval'>): string =>
  `${rule.quotes === 0 ? 'No quotes needed' : `${count(rule.quotes, 'quote')} needed`}, ${
    rule.approval ? 'and someone else approves the supplier' : 'and no approval'
  }.`;

function PurchaseForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadPurchaseForm>> }) {
  const { settings, projects, purchase } = loaded;
  const navigate = useNavigate();
  const asked = new URLSearchParams(useLocation().search).get('project') ?? '';
  const categories = wordChoices(settings.words.costCategories, purchase?.category);
  const [projectId, setProjectId] = useState(
    projects.some((project) => project.id === asked) ? asked : '',
  );
  const [title, setTitle] = useState(purchase?.title ?? '');
  const [need, setNeed] = useState(purchase?.need ?? '');
  const [categoryKey, setCategoryKey] = useState(purchase?.category.key ?? '');
  const project = projects.find((each) => each.id === projectId);
  const currency = purchase?.currency ?? project?.currency ?? 'GBP';
  const [estimate, setEstimate] = useState<unknown>(amountOf(purchase?.estimateMinor, currency));
  const [neededBy, setNeededBy] = useState(purchase?.neededBy ?? null);

  const opened = useOpened(purchase);
  const form = useSubmit(
    ['projectId', 'title', 'categoryKey', 'estimateMinor', 'neededBy', 'need'],
    async () => {
      if (purchase === null && project === undefined) {
        refuse('projectId', 'Choose the project it is for.');
      }
      const body = {
        title,
        need,
        categoryKey,
        estimateMinor: minorOf(estimate) ?? refuse('estimateMinor', dcaMessages.estimate),
        neededBy,
      };
      const saved = await (purchase === null
        ? createPurchase({ projectId, ...body })
        : opened((options) => changePurchase(purchase.id, body, options)));
      navigate(purchasePath(saved.id));
    },
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What you need">
        <div className="flex flex-col gap-5">
          {purchase === null && (
            <ChoiceField
              form={form}
              id="projectId"
              label="Project"
              value={projectId}
              onChange={setProjectId}
              options={projects.map((each) => ({
                value: each.id,
                label: `${each.name} (${each.reference})`,
              }))}
              none="Choose a project"
            />
          )}
          <TextField
            form={form}
            id="title"
            label="What you need to buy"
            value={title}
            onChange={setTitle}
          />
          <ChoiceField
            form={form}
            id="categoryKey"
            label="Cost category"
            value={categoryKey}
            onChange={setCategoryKey}
            options={categories}
            none="Choose a category"
          />
          <AmountField
            // The box shows the project's own currency, so it starts again with another one.
            key={currency}
            form={form}
            id="estimateMinor"
            label="What you expect it to cost"
            hint="Your buying rules go by this until a supplier is chosen, then by their quote."
            value={estimate}
            onChange={setEstimate}
            currency={currency}
          />
          <DateField
            form={form}
            id="neededBy"
            label="Needed by"
            optional
            value={neededBy}
            onChange={setNeededBy}
          />
          <TextField
            form={form}
            id="need"
            label="What it has to do"
            optional
            hint="What you would tell a supplier. An approver reads this too."
            rows={6}
            value={need}
            onChange={setNeed}
          />
        </div>
      </Panel>
      <FormButtons
        submit={purchase === null ? 'Add purchase' : 'Save purchase'}
        form={form}
        cancel={purchase === null ? BUYING_PATH : purchasePath(purchase.id)}
      />
    </form>
  );
}

/** Records something to buy, or changes it before a supplier is chosen. */
export default function PurchaseFormPage() {
  const purchaseId = useParam('purchaseId');
  const title = purchaseId === '' ? 'Buy something' : 'Change a purchase';
  const { state, retry } = useLoad(loadPurchaseForm, purchaseId);
  const canBuy = useCan('dca.buying.manage');
  return (
    <ActivitiesScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Activities', to: ACTIVITIES_PATH },
          { label: 'Buying', to: BUYING_PATH },
          ...(purchaseId === '' ? [] : [{ label: 'Purchase', to: purchasePath(purchaseId) }]),
          { label: title },
        ]}
      />
      {canBuy ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <PurchaseForm key={purchaseId} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="purchases" />
      )}
    </ActivitiesScreen>
  );
}
