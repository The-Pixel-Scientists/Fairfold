# Self-hoster evidence pack

This pack helps an organisation that runs its own deployment show an assessor,
an auditor or a procurement team what the software does for information
security, and what the organisation must do itself.

**Edition:** second edition, 29 December 2026.
**Software release it describes:**
[v1.1.2](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v1.1.2).
If you run another release, read the pack at that release's tag.

## Who this is for

- A grants manager or data protection lead who is filling in a security
  questionnaire or a data protection impact assessment (DPIA).
- An IT person who runs the platform and must answer "how do you know?" for
  each control.
- An assessor who wants to follow each claim to a file, a test or a runbook.

## What the pack says, and what it does not

The software makes controls possible. The operator has to prove them.

- "Provided" means the code does it, and the evidence column shows where.
- "Supported" means the code or a runbook helps, but the operator must
  configure it or run it.
- "Operator only" means no software can do it. Policies, staff training,
  contracts, premises, devices and the management system are in this group.

Nothing here is a certification. The project does not hold ISO 27001
certification or a Cyber Essentials Plus certificate, and no audit has
passed. Those apply to an organisation, and your organisation has to obtain
them. The pack gives you the technical evidence to bring to that work.

Where the software does not do something yet, the pack says "not yet
available".

Some decision records (ADRs) are still marked "proposed". The code and tests
are the evidence. Where a page relies on a proposed ADR, it says so.

## Pages

- [Control mapping](control-mapping.md): ISO 27001:2022 Annex A and Cyber
  Essentials Plus, control by control.
- [DPIA template](dpia-template.md): a data protection impact assessment to
  complete, with the data flows filled in from the records of processing.
- [Accessibility results](accessibility-results.md): what the automated and
  manual checks cover.
- [SBOM and licences](sbom-and-licences.md): how to download and verify the
  software bill of materials and signatures, and the licence inventory.
- [Recorded debt](recorded-debt.md): the definition-of-done items still open.

Module pages, for the platform, the shared record and the first tools:

- [Platform](modules/platform.md)
- [Party](modules/party.md)
- [Grants](modules/grants.md)
- [CRM](modules/crm.md)
- [Due diligence](modules/assure.md)
- [Forms](modules/forms.md)
- [Data protection](modules/privacy.md)
- [Reporting](modules/insight.md)

[Every other tool](modules/other-tools.md) is on one page.

Related guides in this repository:

- [Self-hosting Fairfold](../self-hosting/README.md)
- [Hardening checklist](../self-hosting/hardening.md)
- [Backups and restores](../self-hosting/backup-and-restore.md)
- [Runbooks](../runbooks/README.md)
- [Administrator guide](../admin/README.md)
- [Accessibility documents](../accessibility/README.md)
- [Architecture rules](../ARCHITECTURE.md)
- [Security policy](../../SECURITY.md)

## No feature is gated

Every tool and every feature is in the release anyone can install. No feature
is kept back for a paying customer.

## Licence

This pack is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](../../LICENSE-docs).
You may copy and adapt it, including for your own evidence pack. When you
do, use this attribution line:

> Based on the self-hoster evidence pack by The Pixel Scientists, licensed
> under CC BY 4.0. Changes were made.

The software is licensed under AGPL-3.0-or-later. See
[SBOM and licences](sbom-and-licences.md).

## Using the pack

1. Read the [control mapping](control-mapping.md) and mark which controls
   you meet and how.
2. Complete the [DPIA template](dpia-template.md) for your deployment.
3. Keep the evidence your own way: logs, screenshots, signed records. Linking
   to this pack is not evidence that your deployment works that way.
4. Check each link to a test or file against the version you run.
