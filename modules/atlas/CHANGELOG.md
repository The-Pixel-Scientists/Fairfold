# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.3

### Fixed

- A page left open while a colleague saved the same record is told so before its
  own save goes through: themes, stages, organisation matches and places taken
  off the map.

## v1.2.2

### Fixed

- Open grants and funders are found with or without their accents.
- Three indexes no search could use are gone, so the full file of UK grants takes
  less space and loads sooner (migration 0593).

## v1.2.0

- Who else funds an organisation, on its page in CRM, beside its applications
  and on a page of its own, matched on charity and company number. A name alone
  counts for nothing until somebody confirms it (#877).
- The whole UK set fits: a source may be up to 4 GB and take an hour. It was
  refused over 1 GB (#971).
- An amount written 12,50 in a file of grants was read as 1,250. That
  row now counts as having no amount.

## Up to v1.1.2

- Open grants data in the 360Giving standard, from sources whoever runs the
  server names, loaded every morning with each source's licence and credit
  (#365).
- A map of nations and regions and a table of the same figures by place,
  theme, funder, size and year, with saved views and a CSV download.
- The workspace's own announced grants beside everybody else's.
- Every theme against every place, and gaps to note, look after and look at
  again.
- Pages for funders, grants, sources, themes and settings.
- Gaps in the data warehouse, and what is due on Home.
