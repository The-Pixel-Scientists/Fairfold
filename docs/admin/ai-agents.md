# AI agents

An AI agent is a program your team already uses, such as an assistant, that
can work in Fairfold for one member at a time. It reads what that member can
read, saves drafts for them, and can ask for a change to a record. It decides
nothing, and it changes no record: a person does that.

Fairfold has no AI of its own in this. You choose the agent, and what it reads
goes to whoever runs it. Your data protection impact assessment has to say who
that is.

## Who can do what

| Task                                                  | Permission                                                                   | Roles that have it                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Switch agent access on, choose tools, register agents | Set up API clients, webhooks and agent access, and choose what they may read | Administrator                                                    |
| Connect an agent that acts for you                    | Connect an AI agent that acts for you                                        | Administrator, Programme manager, Due diligence officer, Analyst |
| Decide on a change an agent proposed                  | Check changes an AI agent proposes, and make or decline them                 | Administrator, Programme manager, Due diligence officer          |

Someone who decides on a change also needs the permission to make that change
themselves. An administrator who cannot edit CRM records will not see changes
to them.

## Set up an agent

1. Open **Integrations** and choose **Switch on agent access**.
2. Under **Agent tools**, choose **Switch on** beside each thing agents may do.
   **What it does** says whether a tool reads, drafts or asks for a change. A
   tool that carries personal data asks you to confirm.
3. Choose **Register an agent**. Give it a name your team will know and the
   return address its maker gives.
4. Give the agent the **Server address** and its **Client ID** from this page.

The first time a member uses the agent, it sends them to Fairfold to sign in
and choose what it may use for them. The page lists only the tools their own role
can use. Tools that ask for a change are never
ticked for them, and need a role that includes **Check changes an AI agent
proposes, and make or decline them**. If you have written your own roles, add
it to those whose agents may ask for changes. A connection lasts up to 90 days
and ends if it is not used for 30. A member can end their own at any time, and
so can you.

### Which agents can connect

Any agent that speaks the Model Context Protocol over HTTP and signs in with
OAuth, using the client ID you registered. Fairfold answers the current
revision of the protocol (2026-07-28) and the three before it (2025-03-26,
2025-06-18 and 2025-11-25), so an agent built on an older client library
connects as well as a new one. An agent that can only register itself, with no
place to enter a client ID, cannot connect.

## Changes agents propose

An agent can ask for six kinds of change:

- an organisation's details
- a person's details
- a new entry on a timeline
- who owns a submission
- the labels on a submission
- a monitoring visit

It can never ask for an award, a rejection, a payment, a score, an approval, a
change to someone's role, or anything in Case Management.

### Decide on one

1. Open **Integrations**, then **Decide on them**. Home links there too when
   something is waiting.
2. Open a change. **What would change** shows each part of the record as it
   stands and as it would become. The agent's reason is below it.
3. Check it. An agent can be wrong, or repeat something a letter or a form
   told it.
4. Choose **Make this change** or **Decline it**. You can leave a note for your
   colleagues. The agent does not see it.

The change is made at once and in your name, as if you had typed it. The
record's history shows it, and the audit log says that an agent proposed it.

You may see one of these instead of **Make this change**:

| What it says                                             | What to do                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The record has changed since this was proposed           | Compare the three columns. Decline it, or change the record yourself.                |
| A colleague has to decide on this one                    | Your own agent proposed it, and your organisation asks for a second person.          |
| Someone else decides on this one                         | Your role cannot make this change. You can withdraw it if your agent proposed it.    |
| The record can no longer be changed                      | It was removed, merged or closed. Decline it.                                        |
| Agents may not propose this kind of change at the moment | The tool is switched off. Decline it, or wait until an administrator switches it on. |

### Settings

On the list of changes, an administrator can choose **Settings**.

- **Days a change waits for a decision.** 14 unless you change it. After that
  it runs out and nobody can make it. The agent can propose it again.
- **Days a settled change is kept.** 365 unless you change it. The audit log
  keeps its own record of who read it and who decided. A change about somebody
  under a legal hold is kept until the hold is lifted.
- **Someone other than the member whose agent proposed a change must make it.**
  Off unless you switch it on.

### See how well it works

The page has a chart of the last 12 months and a table of each agent, with how
much of what it proposed people made. If most of it is declined, switch that
tool off or ask whoever runs the agent why.

## If something looks wrong

- **Stop one agent.** Under **Registered agents**, choose **Remove**. Every
  connection to it ends at once.
- **Stop every agent.** Choose **Switch off agent access**.
- **See what it did.** Open **Audit log** and filter by Integrations. Each call
  names the member, the agent's connection and the records it read.

Changes already waiting stay until someone decides or they run out. Switching a
tool off stops anyone making the changes it proposed until it is back on.
