# Impact results as files

A board paper, a trustee report or your own spreadsheet often needs the
figures behind Impact's pages. Two downloads give them to you as CSV files
that open in Excel, Google Sheets or LibreOffice.

## Who can download

| Download         | Permission                            | Roles that have it         |
| ---------------- | ------------------------------------- | -------------------------- |
| Download results | View outcomes, indicators and results | Programme manager, Analyst |
| Download roll-up | View outcomes, indicators and results | Programme manager, Analyst |

Each download is recorded in the [audit log](audit-log.md) as a read of the
framework. The event names the framework and nothing that the file holds.

## Download results

1. Open the framework in **Impact**.
2. Under **Results**, choose what to show: all indicators or one. If the page
   is showing one programme, the file holds that programme's results alone.
3. Choose **Download results**.

The file holds every result the section is showing, not only the first page,
latest period first. One file holds at most 20,000 results. If more match,
the page says so: choose one indicator at a time to take the rest.

| Column         | What it holds                                                                   |
| -------------- | ------------------------------------------------------------------------------- |
| Outcome        | The outcome the indicator belongs to                                            |
| Indicator      | The indicator's name                                                            |
| Unit           | Your own word for what is counted where you gave one, otherwise the unit        |
| Programme      | The programme the result is for, or "All programmes"                            |
| Grant          | The grant that reported it, as staff see it, or empty for your own measurements |
| Period start   | The first day the result covers                                                 |
| Period end     | The last day the result covers                                                  |
| Value          | The figure. Money is in pounds, such as `2500.50`                               |
| Source         | "Our own measurement" or "A grantee's report"                                   |
| Note           | The note recorded with the result                                               |
| Evidence files | How many files are kept with the result                                         |
| Recorded       | When the result was recorded, in UTC                                            |
| Last changed   | When it was last corrected, in UTC                                              |

## Download roll-up

1. Open the framework and choose **Results across the portfolio**.
2. In **Show results for**, choose all programmes or one.
3. Choose **Download roll-up**.

For each indicator, in the framework's order, the file gives one line for all
programmes, then one line for each programme with a result or a target. Your
own measurements, which name no programme, are on a line called "The funder's
own". When one programme is chosen, each indicator has that programme's line
alone.

| Column              | What it holds                                                   |
| ------------------- | --------------------------------------------------------------- |
| Outcome             | The outcome the indicator belongs to                            |
| Indicator           | The indicator's name                                            |
| Unit                | As in the results file                                          |
| How results combine | Added up, averaged, or the latest result, as the indicator says |
| Programme           | "All programmes", a programme's title, or "The funder's own"    |
| Combined figure     | The results combined by the indicator's rule; empty if none     |
| Target              | The targets combined by the same rule; empty if none is set     |
| Baseline            | The baselines combined by the same rule; empty if none is set   |
| Grants reporting    | How many grants gave a result                                   |
| Results             | How many results were combined                                  |

## Safe to open

A note that starts with `=`, `+`, `-` or `@` is saved with a `'` in front, so
a spreadsheet shows it as text and never runs it as a formula.
