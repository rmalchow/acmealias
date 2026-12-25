# AcmeAlias Helm chart

Runs the AcmeAlias service (`acmeservice`) and its marketing site (`acmesite`) on a Kubernetes cluster. The same cluster
setup as the PicoIDP chart: CloudNativePG for PostgreSQL, an ingress controller for the web hosts.

The chart does **not** run the identity provider. Sign-in goes to two authentik OIDC applications that must already exist
(see [Identity provider](#identity-provider)).

```sh
helm upgrade --install acmealias deploy/helm/acmealias -f my-values.yaml
```

`examples/values-cnpg.yaml` is a complete example with placeholder names. `helm lint --strict` and `helm template` run on it
in CI (`.forgejo/workflows/ci.yml`).

## What it deploys

| Resource | What it is for |
| --- | --- |
| Deployment `<release>-acmealias` | The service. Recreate strategy: a migration may change a table the old version still reads. |
| Service `<release>-acmealias` | HTTP on 8080: the customer console, the staff console, the API, the challenge protocol, `/healthz`. |
| Service `<release>-acmealias-dns` | **DNS on UDP and TCP 53**, on a LoadBalancer. See [The DNS listener](#the-dns-listener). |
| Ingress | The console host and the staff host to the service; the `www` host to the site. |
| Deployment and Service `<release>-acmealias-site` | The marketing site, on 8080. Off with `site.enabled: false`. |
| Cluster `<release>-acmealias-db` | A PostgreSQL cluster (CloudNativePG). Off with `database.cnpg.enabled: false`. |
| Secret `<release>-acmealias` | The four sensitive values, only when `secret.existingSecret` is not set. |

## Settings you must supply

Each of these fails the render with its name when it is missing (`templates/_helpers.tpl`).

- `hosts.console`, `hosts.staff`, and `hosts.www` (when the site is on): the three public names, hosts only.
- `zone.name`, `zone.primaryNS`, `zone.hostmaster`, `zone.nsNames`: the DNS zone and the nameservers published for it.
- `oidc.issuer`, `oidc.clientID`, `oidc.staffIssuer`, `oidc.staffClientID`: the two OIDC applications.
- `trustedProxyCIDRs`: the pod range of the ingress controller. Requests are believed only from here.
- The database: `database.cnpg.enabled`, or `database.existingSecret` holding a connection URL.
- The secret: `secret.existingSecret` (preferred) holding these keys, or `secret.values` with them:
  - `ACME_OIDC_CLIENT_SECRET`, `ACME_STAFF_OIDC_CLIENT_SECRET`
  - `ACME_MAIL_SMTP_USER`, `ACME_MAIL_SMTP_PASSWORD` (when `mail.smtpAddr` is set)

Every other `ACME_*` setting the service reads is in `values.yaml`, documented next to its key. Anything else goes under
`env:` by its name (see `config.yaml` for the list and the defaults).

## The DNS listener

A nameserver is reached by the whole internet, so its Service is not the ingress. Three things the production stack learned
the hard way apply here too (see `production/docker-compose.yml`):

- **Both transports.** UDP and TCP on 53. TCP is the fallback for answers that do not fit a UDP packet; a nameserver that
  answers only UDP fails in confusing ways. The Service declares both.
- **The public address.** Set `dns.service.loadBalancerIP` to the address the NS records point at, if the cluster needs it
  named. The LoadBalancer must support a mixed-protocol Service (UDP and TCP on one name); if yours does not, split
  `dns.service` into two Services, one per protocol.
- **IPv6 is a separate Service.** A LoadBalancer Service is one address family. If the NS records carry AAAA records, publish the
  IPv6 address with its own Service (`ipFamilies: [IPv6]`), or the nameserver is unreachable over IPv6. The chart does not
  create that second Service.

The container binds port 53 without root: the binary carries `cap_net_bind_service` as a file capability, and the
container's capabilities are dropped to `ALL` except `NET_BIND_SERVICE`, which is the one that grant needs.

## Identity provider

Two OIDC applications, as in production, both on the same authentik:

- The **console** application: its redirect URI `https://<hosts.console>/api/v1/auth/callback`, and its logout URI
  `https://<hosts.console>/` (or `oidc.postLogoutRedirectURL`, if you send sign-outs elsewhere).
- The **staff** application: its redirect URI `https://<hosts.staff>/api/admin/auth/callback`, bound to the group named in
  `oidc.staffAdminGroups`.

The blueprint in `development/authentik/blueprints/acmeservice.yaml` is the reference for both. The chart does not create them.

## Database

With `database.cnpg.enabled`, the cluster's app role owns the `acmealias` database and schema. That role is not a superuser
and has no `BYPASSRLS`, which the service requires to start: row-level security applies to it. Migrations run on start.

Without CloudNativePG, point `database.existingSecret` at a connection URL for a role with the same properties (see
`production/postgres-init/02-create-app-role.sh`).

## Upgrades

Recreate on every upgrade, and the image tag defaults to the chart's `appVersion`, which the release sets. Pin `image.tag`
to a commit only to deploy an immutable build.
