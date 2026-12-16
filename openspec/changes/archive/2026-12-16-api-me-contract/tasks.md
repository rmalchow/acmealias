## 1. Handler and route

- [x] 1.1 Add `accountMe` (GET) and `accountMePatch` (405 with `Allow: GET`) in `backend/internal/httpapi/account.go`, with the contract defaults written out beside each field
- [x] 1.2 Register `GET /api/me` (behind `o.Guard.Authenticated()`) and `PATCH /api/me` in `backend/internal/httpapi/admin.go`, beside the `/api/v1` group and outside it

## 2. Tests

- [x] 2.1 Add `backend/internal/httpapi/account_test.go`: full shape for a signed-in person with a stored address; empty email when none was given; 401 signed out; 405 with `Allow: GET` for PATCH; `/api/v1/me` keeps its own fields
- [x] 2.2 Run `go vet` and the httpapi tests against a live PostgreSQL (the DB-backed tests skip without `TEST_DATABASE_URL`)

## 3. Spec

- [x] 3.1 Write the ADDED requirements in `specs/identity-and-roles/spec.md`
- [x] 3.2 Validate the change with `openspec validate api-me-contract`
- [x] 3.3 Sync the delta into `openspec/specs/identity-and-roles/spec.md` and archive the change
