# Scanner root

The cell's virus scanner ([ADR 0047](../../../../docs/adr/0047-file-uploads.md)):
ClamAV on one private Compute Engine machine, because clamd speaks plain TCP
and Cloud Run serves only HTTP. The services root's `TF_VAR_clamd` is this
root's `clamd` output.

| Resource                                       | What it is                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `tps-<environment>-<cell>-scanner`             | An e2-medium Container-Optimized OS machine in the Cloud Run subnet, with no external address, running the stack's ClamAV image |
| The same name, an address                      | Its fixed internal address                                                                                                      |
| `tps-<environment>-<cell>-allow-clamd`         | A firewall rule admitting port 3310 from the Cloud Run subnet to this machine only                                              |
| `tps-<environment>-<cell>-scanner`, an account | Its own service account, with no role                                                                                           |

ClamAV takes about a minute to load its signatures after each boot, and
freshclam keeps them up to date through the cell's Cloud NAT. While it is
down, uploads stop and everything else keeps working.

For [a demo](../../demo/README.md#what-you-can-turn-on), `region` puts it
beside the demo's services, and `low_memory` fits it on an `e2-small`: clamd
then scans nothing while it reloads its signatures, and freshclam does not
load new ones to test them first. An apply starts the machine again if Google
or a person stopped it.

## Apply

After the network root:

```sh
tofu -chdir=infra/terraform/gcp/scanner init \
  -backend-config="bucket=<state bucket>" \
  -backend-config="prefix=$TF_VAR_environment/$TF_VAR_cell/scanner"
tofu -chdir=infra/terraform/gcp/scanner apply
```

## Rolling back

Re-apply the previous commit. The machine keeps nothing: destroying and
re-creating it loses only its downloaded signature updates.
