// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Checkbox,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  Link,
  minorOf,
  Notice,
  PageHeader,
  Panel,
  PartyField,
  refuse,
  TextField,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSubmit,
  WhenLoaded,
  wholeOf,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundParty } from '@pixel-scientists/ui';
import { idSchema } from '@pixel-scientists/domain';
import { useState } from 'react';

import { contractWarningLabels, dcaMessages } from '../contracts/index.ts';
import type { ContractChange } from '../contracts/index.ts';
import { changeContract, createContract, loadContractForm } from './loaders.ts';
import { ActivitiesScreen, ReadOnly, useParam } from './parts.tsx';
import { ACTIVITIES_PATH, contractPath, CONTRACTS_PATH, purchasePath } from './paths.ts';
import { money } from './words.ts';

const FIELDS = [
  'projectId',
  'supplierId',
  'title',
  'reference',
  'categoryKey',
  'valueMinor',
  'signedOn',
  'startsOn',
  'endsOn',
  'noticeDays',
  'reason',
];

function ContractForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadContractForm>> }) {
  const { settings, projects, contract, purchase } = loaded;
  const navigate = useNavigate();
  const query = new URLSearchParams(useLocation().search);
  const quote = purchase?.quoteList.find((each) => each.id === query.get('quote'));
  // What a purchase settled is what its contract starts from.
  const chosen =
    quote === undefined
      ? purchase === null || purchase.supplier === null
        ? null
        : { supplier: purchase.supplier, amountMinor: purchase.amountMinor }
      : quote;
  const asked = purchase?.project.id ?? query.get('project') ?? '';
  const categories = wordChoices(
    settings.words.costCategories,
    contract?.category ?? purchase?.category,
  );
  const [projectId, setProjectId] = useState(
    projects.some((project) => project.id === asked) ? asked : '',
  );
  const currency =
    contract?.currency ??
    purchase?.currency ??
    projects.find((each) => each.id === projectId)?.currency ??
    'GBP';
  const [supplier, setSupplier] = useState<FoundParty | null>(
    contract?.supplier ?? chosen?.supplier ?? null,
  );
  const [title, setTitle] = useState(contract?.title ?? purchase?.title ?? '');
  const [reference, setReference] = useState(contract?.reference ?? '');
  const [categoryKey, setCategoryKey] = useState(
    contract?.category.key ?? purchase?.category.key ?? '',
  );
  const [value, setValue] = useState<unknown>(
    amountOf(contract?.valueMinor ?? chosen?.amountMinor, currency),
  );
  const [signedOn, setSignedOn] = useState(contract?.signedOn ?? null);
  const [startsOn, setStartsOn] = useState(contract?.startsOn ?? null);
  const [endsOn, setEndsOn] = useState(contract?.endsOn ?? null);
  const [notice, setNotice] = useState(
    contract === null || contract.noticeDays === null ? '' : String(contract.noticeDays),
  );
  const [renews, setRenews] = useState(contract?.renews ?? false);
  const [reason, setReason] = useState(contract?.reason ?? '');

  const opened = useOpened(contract);
  const form = useSubmit(FIELDS, async () => {
    if (contract === null && projectId === '') {
      refuse('projectId', 'Choose the project it is for.');
    }
    const body: ContractChange = {
      supplierId: supplier?.id ?? refuse('supplierId', dcaMessages.supplier),
      reference,
      title,
      categoryKey,
      valueMinor: minorOf(value) ?? refuse('valueMinor', dcaMessages.contractValue),
      signedOn,
      startsOn: startsOn ?? '',
      endsOn,
      noticeDays: wholeOf('noticeDays', notice, dcaMessages.noticeDays),
      renews,
      reason,
    };
    const saved = await (contract === null
      ? createContract({ projectId, purchaseId: purchase?.id ?? null, ...body })
      : opened((options) => changeContract(contract.id, body, options)));
    navigate(contractPath(saved.id));
  });
  const why = form.errorFor('reason') !== undefined || reason !== '';

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {purchase !== null && (
        <Notice
          tone="info"
          title={
            purchase.state === 'approved' &&
            purchase.supplier !== null &&
            purchase.amountMinor !== null
              ? `${purchase.supplier.name} was approved at ${money(purchase.amountMinor, currency)}`
              : 'From a purchase'
          }
          action={<Link to={purchasePath(purchase.id)}>Open the purchase</Link>}
        >
          What was asked for there fills in this form. Change anything the contract says
          differently.
        </Notice>
      )}
      <Panel title="The contract">
        <div className="flex flex-col gap-5">
          {contract === null && purchase === null && (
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
          <PartyField
            id="supplierId"
            label="Supplier"
            hint="Search the shared record. Add them there first if they are new to you."
            party={supplier}
            onChange={setSupplier}
            error={form.errorFor('supplierId')}
          />
          <TextField form={form} id="title" label="Title" value={title} onChange={setTitle} />
          <TextField
            form={form}
            id="reference"
            label="Reference"
            hint="The number on the contract, or your own."
            className="max-w-64"
            value={reference}
            onChange={setReference}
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
            id="valueMinor"
            label="Worth in all"
            hint="With any tax you cannot reclaim."
            value={value}
            onChange={setValue}
            currency={currency}
          />
        </div>
      </Panel>
      <Panel title="When it runs">
        <div className="flex flex-col gap-5">
          <DateField
            form={form}
            id="signedOn"
            label="Signed on"
            optional
            value={signedOn}
            onChange={setSignedOn}
          />
          <DateField
            form={form}
            id="startsOn"
            label="First day"
            value={startsOn}
            onChange={setStartsOn}
          />
          <DateField
            form={form}
            id="endsOn"
            label="Last day"
            optional
            value={endsOn}
            onChange={setEndsOn}
          />
          <TextField
            form={form}
            id="noticeDays"
            label="Days of notice to end it"
            optional
            hint="You are told as the last day to give notice comes up."
            numeric
            className="max-w-24"
            value={notice}
            onChange={setNotice}
          />
          <div>
            <Checkbox
              id="renews"
              label="It carries on past its last day unless someone ends it"
              checked={renews}
              onCheckedChange={setRenews}
            />
          </div>
        </div>
      </Panel>
      {why && (
        <Panel title="Going ahead in spite of a warning">
          <div className="flex flex-col gap-4">
            {contract !== null && contract.warnings.length > 0 && (
              <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink">
                {contract.warnings.map((warning) => (
                  <li key={warning}>{contractWarningLabels[warning]}</li>
                ))}
              </ul>
            )}
            <TextField
              form={form}
              id="reason"
              label="Why you are going ahead"
              hint="It stays on the contract's record, beside what the check found."
              rows={4}
              value={reason}
              onChange={setReason}
            />
          </div>
        </Panel>
      )}
      <FormButtons
        submit={contract === null ? 'Record contract' : 'Save contract'}
        form={form}
        cancel={
          contract !== null
            ? contractPath(contract.id)
            : purchase !== null
              ? purchasePath(purchase.id)
              : CONTRACTS_PATH
        }
      />
    </form>
  );
}

/** Records a contract with a supplier, or changes one. */
export default function ContractFormPage() {
  const contractId = useParam('contractId');
  const asked = new URLSearchParams(useLocation().search).get('purchase') ?? '';
  const purchaseId = contractId === '' && idSchema.safeParse(asked).success ? asked : '';
  const title = contractId === '' ? 'Record a contract' : 'Change a contract';
  const key = `${contractId}/${purchaseId}`;
  const { state, retry } = useLoad(loadContractForm, key);
  const canBuy = useCan('dca.buying.manage');
  return (
    <ActivitiesScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Activities', to: ACTIVITIES_PATH },
          { label: 'Contracts', to: CONTRACTS_PATH },
          ...(contractId === '' ? [] : [{ label: 'Contract', to: contractPath(contractId) }]),
          { label: title },
        ]}
      />
      {canBuy ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <ContractForm key={key} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="contracts" />
      )}
    </ActivitiesScreen>
  );
}
