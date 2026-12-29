// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an accounts package sends a member back to after they sign in to it
// (ADR 0120). What it sent works once, so nothing is taken until the member
// says to: a page that did it by itself could do it twice.

import {
  Button,
  Link,
  Notice,
  PageHeader,
  useAction,
  useNavigate,
  useSearch,
  useStepUp,
} from '@pixel-scientists/ui';

import { accountsReturnSchema } from '../contracts/index.ts';
import type { AccountsSignInAnswer } from '../contracts/index.ts';
import { finishSignIn } from './loaders.ts';
import { PaymentsScreen } from './owed-parts.tsx';
import { ACCOUNTS_PATH, PAYMENTS_PATH } from './paths.ts';

const TITLE = 'Finish linking your accounts';

function Finish({ answer }: { answer: AccountsSignInAnswer }) {
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const navigate = useNavigate();
  return (
    <>
      {action.said}
      <Notice tone="success" title="You have signed in to your accounts package">
        <div className="flex flex-col gap-4">
          <p>
            One step is left. Fairfold then reads your accounts, and nothing is sent until you
            choose what goes.
          </p>
          <div>
            <Button
              variant="primary"
              onClick={() =>
                void action.run(
                  () => finishSignIn(answer),
                  () => {
                    navigate(ACCOUNTS_PATH, { replace: true });
                    return 'Linked.';
                  },
                )
              }
            >
              Finish linking
            </Button>
          </div>
        </div>
      </Notice>
      {stepUp.dialog}
    </>
  );
}

export default function AccountsConnectedPage() {
  const search = useSearch(accountsReturnSchema);
  const answer = search.success && 'code' in search.data ? search.data : null;
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: TITLE },
        ]}
      />
      {answer === null ? (
        <Notice tone="warning" title="You are not signed in to your accounts package">
          The sign-in was cancelled, or did not come back whole. Nothing has changed.{' '}
          <Link to={ACCOUNTS_PATH}>Go back and start it again</Link>.
        </Notice>
      ) : (
        <Finish answer={answer} />
      )}
    </PaymentsScreen>
  );
}
