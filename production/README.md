# Production deployment

What runs on `vps-euc` at `/docker/acme`, kept here because a deployment that
exists only on the server is a deployment nobody can review, diff or rebuild.

```
docker-compose.yml          the stack
env.example                 every key .env needs, with the values stripped
postgres-init/              role and database bootstrap, run ONCE on a fresh cluster
traefik/acme.yml            the ingress, copied to /docker/traefik/config/config/
```

## Deploying

1. `mkdir -p /docker/acme && cd /docker/acme`
2. Copy `docker-compose.yml` and `postgres-init/` here.
3. `cp env.example .env`, fill every value, `chmod 600 .env`.
4. Copy `traefik/acme.yml` to `/docker/traefik/config/config/` — the file
   provider picks it up without a restart.
5. `docker compose up -d postgres` and wait for healthy, so the init scripts
   run against an empty cluster with nothing racing them.
6. `docker compose up -d picoidp` and register the two OIDC clients in picoidp
   before anything else: `picoalias-console` (the customer console, redirect
   `https://console.picoalias.com/api/v1/auth/callback`) and `picoalias-admin`
   (the staff console, redirect `https://admin.picoalias.com/api/admin/auth/callback`).
   Their secrets go into `.env` as `PICOALIAS_OIDC_CLIENT_SECRET` and
   `PICOALIAS_ADMIN_OIDC_CLIENT_SECRET`. The staff client admits only the
   `acmealias-admins` group.
7. `docker compose up -d`.

## What is NOT here

`.env` itself, and it never should be — it holds the database password, the
picoidp password pepper and key encryption key, the two OIDC client secrets and
the mail passwords.
