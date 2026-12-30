// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { setUpRouterTests } from '../../test/routerTesting.tsx';
import { Button } from '../Button.tsx';
import { Dialog } from '../dialog/index.ts';
import { ErrorSummary } from '../ErrorSummary.tsx';
import { FormField, Input } from '../FormField.tsx';
import { Panel } from '../layout/index.ts';
import { PageHeading } from '../PageHeading.tsx';
import { KEEP_AFTER_MS } from './focusKeeper.ts';
import { Link, Router, useLocation } from './index.ts';

setUpRouterTests();

function show(
  page: ComponentType,
  more: { path: string; title: string; component: ComponentType }[] = [],
) {
  window.history.replaceState(null, '', '/');
  render(<Router routes={[{ path: '/', title: 'Grant', component: page }, ...more]} />);
}

const settle = () => new Promise((done) => setTimeout(done, KEEP_AFTER_MS * 3));
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const focused = () => document.activeElement;

async function focusLandsOn(role: string, name: string) {
  await waitFor(() => {
    expect(focused()).toBe(screen.getByRole(role, { name }));
  });
}

/** A panel whose button is replaced by the form it opens, as a grant's risks are. */
function Risks({ children }: { children?: ReactNode }) {
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="Risks">
      {children}
      {adding ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setAdding(false);
          }}
        >
          <FormField label="What could go wrong">
            <Input />
          </FormField>
          <Button type="submit">Record a risk</Button>
          <Button
            onClick={() => {
              setAdding(false);
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <Button
          onClick={() => {
            setAdding(true);
          }}
        >
          Record a risk
        </Button>
      )}
    </Panel>
  );
}

/** A frame that is drawn afresh between the sign-in pages and the app, as each app's is. */
function Frames({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return pathname === '/sign-in' ? children : <main>{children}</main>;
}

describe('focus: when the control that had it goes', () => {
  function Page() {
    return (
      <>
        <PageHeading>Riverside Trust</PageHeading>
        <Risks />
      </>
    );
  }

  it('goes to the first field of the form that replaced the button', async () => {
    show(Page);
    await press('Record a risk');
    await focusLandsOn('textbox', 'What could go wrong');
  });

  it('goes back to the button when the form is cancelled, or sent', async () => {
    show(Page);
    await press('Record a risk');
    await focusLandsOn('textbox', 'What could go wrong');
    await press('Cancel');
    await focusLandsOn('button', 'Record a risk');

    await press('Record a risk');
    await focusLandsOn('textbox', 'What could go wrong');
    await userEvent.keyboard('Flooding{Enter}');
    await focusLandsOn('button', 'Record a risk');
  });

  it('goes to the next row when one is taken off its list, and to the section when none is left', async () => {
    function Tasks() {
      const [tasks, setTasks] = useState(['Call the trust', 'Check the budget']);
      return (
        <>
          <PageHeading>My tasks</PageHeading>
          <Panel title="To do">
            <ul>
              {tasks.map((task) => (
                <li key={task}>
                  <Button
                    onClick={() => {
                      setTasks((now) => now.filter((other) => other !== task));
                    }}
                  >
                    Mark {task} as done
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      );
    }
    show(Tasks);
    await press('Mark Call the trust as done');
    // The row and not its button, so a key held down does not mark the next task as done too.
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('LI');
    });
    expect(document.activeElement?.textContent).toBe('Mark Check the budget as done');
    await press('Mark Check the budget as done');
    await focusLandsOn('heading', 'To do');
  });

  it('goes to the heading of the page when the whole of it is read again', async () => {
    function Submission() {
      const [stage, setStage] = useState('Eligibility');
      const [loading, setLoading] = useState(false);
      useEffect(() => {
        if (!loading) return undefined;
        const timer = setTimeout(() => {
          setStage('Assessment');
          setLoading(false);
        }, KEEP_AFTER_MS * 2);
        return () => {
          clearTimeout(timer);
        };
      }, [loading]);
      if (loading) return <p>Loading</p>;
      return (
        <>
          <PageHeading>Riverside Trust, {stage}</PageHeading>
          {stage === 'Eligibility' && (
            <Button
              onClick={() => {
                setLoading(true);
              }}
            >
              Send to assessment
            </Button>
          )}
        </>
      );
    }
    show(Submission);
    await press('Send to assessment');
    await focusLandsOn('heading', 'Riverside Trust, Assessment');
  });

  it('goes to the same control when it is only drawn again', async () => {
    function Filters() {
      const [applied, setApplied] = useState(0);
      return (
        <>
          <PageHeading>Audit log</PageHeading>
          <form
            key={applied}
            onSubmit={(event) => {
              event.preventDefault();
              setApplied((count) => count + 1);
            }}
          >
            <Input aria-label="Entity" />
            <Button type="submit">Apply filters</Button>
          </form>
        </>
      );
    }
    show(Filters);
    const before = screen.getByRole('button', { name: 'Apply filters' });
    await userEvent.click(before);
    await focusLandsOn('button', 'Apply filters');
    expect(focused()).not.toBe(before);
  });

  it('goes to the section when the button that opened a dialog went as it closed', async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      const [removed, setRemoved] = useState(false);
      return (
        <>
          <PageHeading>Riverside Trust</PageHeading>
          <Panel title="Partners">
            {!removed && (
              <Button
                onClick={() => {
                  setOpen(true);
                }}
              >
                Remove Hillside
              </Button>
            )}
          </Panel>
          <Dialog
            open={open}
            onOpenChange={setOpen}
            title="Remove Hillside?"
            actions={
              <Button
                onClick={() => {
                  setRemoved(true);
                  setOpen(false);
                }}
              >
                Remove
              </Button>
            }
          />
        </>
      );
    }
    show(Page);
    await press('Remove Hillside');
    await press('Remove');
    await focusLandsOn('heading', 'Partners');
  });

  it('is left alone when the page has put it somewhere itself', async () => {
    function Page() {
      const [sent, setSent] = useState(false);
      return (
        <>
          <PageHeading>Messages</PageHeading>
          {sent ? (
            <p
              tabIndex={-1}
              role="note"
              aria-label="Sent"
              ref={(element) => {
                element?.focus();
              }}
            />
          ) : (
            <Button
              onClick={() => {
                setSent(true);
              }}
            >
              Send
            </Button>
          )}
        </>
      );
    }
    show(Page);
    await press('Send');
    await settle();
    expect(focused()).toBe(screen.getByRole('note', { name: 'Sent' }));
  });

  it('is not taken from someone who has let go of it', async () => {
    function Page() {
      const [shown, setShown] = useState(true);
      useEffect(() => {
        const takeAway = () => {
          setShown(false);
        };
        window.addEventListener('someone-else-withdrew', takeAway);
        return () => {
          window.removeEventListener('someone-else-withdrew', takeAway);
        };
      }, []);
      return (
        <>
          <PageHeading>Riverside Trust</PageHeading>
          <p>Some words</p>
          {shown && <Button>Withdraw</Button>}
        </>
      );
    }
    show(Page);
    await press('Withdraw');
    await userEvent.click(screen.getByText('Some words'));
    expect(focused()).toBe(document.body);
    await settle();
    window.dispatchEvent(new Event('someone-else-withdrew'));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    });
    await settle();
    expect(focused()).toBe(document.body);
  });
});

describe('focus: on a page whose heading comes after its data', () => {
  function Late() {
    const [name, setName] = useState<string | null>(null);
    useEffect(() => {
      const timer = setTimeout(() => {
        setName('Trustees');
      }, 30);
      return () => {
        clearTimeout(timer);
      };
    }, []);
    return name === null ? (
      <Button>Stop loading</Button>
    ) : (
      <>
        <PageHeading>{name}</PageHeading>
        <Button>Stop loading</Button>
      </>
    );
  }
  const Start = () => (
    <>
      <PageHeading>Governance</PageHeading>
      <Link to="/late">Trustees</Link>
    </>
  );

  it('moves to the heading when it arrives', async () => {
    show(Start, [{ path: '/late', title: 'Board or group', component: Late }]);
    await userEvent.click(screen.getByRole('link', { name: 'Trustees' }));
    await focusLandsOn('heading', 'Trustees');
  });
});

describe('focus: when a form with no summary is refused', () => {
  function Ask({ summary = false, wait = 0 }: { summary?: boolean; wait?: number }) {
    const [error, setError] = useState<string | undefined>();
    return (
      <>
        <PageHeading>Send back</PageHeading>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setTimeout(() => {
              setError('Enter a reason');
            }, wait);
          }}
        >
          {summary && error !== undefined && (
            <ErrorSummary errors={[{ fieldId: 'reason', message: error }]} />
          )}
          <FormField id="reason" label="Reason" error={error}>
            <Input />
          </FormField>
          <Button>Add a line</Button>
          <Button type="submit">Send</Button>
        </form>
      </>
    );
  }

  it.each([
    ['at once', 0],
    ['by the server', KEEP_AFTER_MS * 3],
  ])('goes to the field that is wrong, when it is refused %s', async (_, wait) => {
    show(() => <Ask wait={wait} />);
    await press('Send');
    await focusLandsOn('textbox', 'Reason');
  });

  it('goes there again when the same thing is still wrong', async () => {
    show(() => <Ask />);
    await press('Send');
    await focusLandsOn('textbox', 'Reason');
    await press('Send');
    await focusLandsOn('textbox', 'Reason');
  });

  it('waits for the answer when a field was wrong the last time', async () => {
    function Invite() {
      const [value, setValue] = useState('');
      const [error, setError] = useState<string | undefined>();
      const [pending, setPending] = useState(false);
      const [sent, setSent] = useState(false);
      return (
        <>
          <PageHeading>Team</PageHeading>
          <p>{sent && 'Invitation sent'}</p>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (value === '') {
                setError('Enter an email address');
                return;
              }
              // As most forms do, it keeps the old message until the server has answered.
              setPending(true);
              setTimeout(() => {
                setPending(false);
                setError(undefined);
                setSent(true);
              }, KEEP_AFTER_MS * 4);
            }}
          >
            <FormField label="Email address" error={error}>
              <Input
                value={value}
                onChange={(event) => {
                  setValue(event.currentTarget.value);
                }}
              />
            </FormField>
            <Button type="submit" aria-disabled={pending || undefined}>
              Send invitation
            </Button>
          </form>
        </>
      );
    }
    show(Invite);
    await press('Send invitation');
    await focusLandsOn('textbox', 'Email address');
    await userEvent.keyboard('new@example.org');
    const button = screen.getByRole('button', { name: 'Send invitation' });
    await userEvent.click(button);
    await settle();
    expect(focused()).toBe(button);
    await screen.findByText('Invitation sent');
    await settle();
    expect(focused()).toBe(button);
  });

  it('stays on a summary that has taken it', async () => {
    show(() => <Ask summary />);
    await press('Send');
    await settle();
    expect(focused()).toBe(screen.getByRole('alert'));
  });

  it('stays on another button of the form, whatever was wrong already', async () => {
    show(() => <Ask />);
    await press('Send');
    await focusLandsOn('textbox', 'Reason');
    await press('Add a line');
    await settle();
    expect(focused()).toBe(screen.getByRole('button', { name: 'Add a line' }));
  });
});

describe('a change of frame', () => {
  it('takes focus to the new heading, and still keeps it afterwards', async () => {
    window.history.replaceState(null, '', '/sign-in');
    render(
      <Router
        layout={Frames}
        routes={[
          { path: '/sign-in', title: 'Sign in', component: () => <Link to="/">Go in</Link> },
          {
            path: '/',
            title: 'Grant',
            component: () => (
              <>
                <PageHeading>Grant</PageHeading>
                <Risks />
              </>
            ),
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Go in' }));
    await focusLandsOn('heading', 'Grant');
    await press('Record a risk');
    await focusLandsOn('textbox', 'What could go wrong');
  });
});

describe('a page that draws its heading again once it has loaded', () => {
  function Retention() {
    const [name, setName] = useState<string | null>(null);
    useEffect(() => {
      const timer = setTimeout(() => {
        setName('Briefing');
      }, KEEP_AFTER_MS);
      return () => {
        clearTimeout(timer);
      };
    }, []);
    return name === null ? (
      <PageHeading key="loading">How long responses are kept</PageHeading>
    ) : (
      <div>
        <PageHeading>{name}</PageHeading>
        <form>
          <FormField label="Months">
            <Input />
          </FormField>
        </form>
      </div>
    );
  }

  it('keeps the person on the heading, and not in the form below it', async () => {
    show(
      () => <Link to="/retention">Change how long</Link>,
      [{ path: '/retention', title: 'Retention', component: Retention }],
    );
    await userEvent.click(screen.getByRole('link', { name: 'Change how long' }));
    await focusLandsOn('heading', 'Briefing');
    await settle();
    expect(focused()).toBe(screen.getByRole('heading', { name: 'Briefing' }));
  });
});
