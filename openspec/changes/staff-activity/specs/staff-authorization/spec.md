## ADDED Requirements

### Requirement: Staff are the members of configured identity-provider groups

The service SHALL read a configured list of admin groups (`staff.admin_groups`,
`PICOALIAS_STAFF_ADMIN_GROUPS`), defaulting to `acmealias-admins`.

A session SHALL be staff when the groups recorded for it at sign-in, after the configured group
prefix is stripped, contain at least one listed group, compared exactly and case-sensitively. An
empty list SHALL make no session staff.

Being staff SHALL be evaluated on every request from the recorded groups and the running
configuration, and SHALL NOT be stored on the session. Staff authorization SHALL NOT consult any
account membership, role or grant.

#### Scenario: A listed group makes a session staff

- **WHEN** a session's recorded groups are `acme-admin` and `acmealias-admins` and the admin groups are the default
- **THEN** the session is staff

#### Scenario: No listed group

- **WHEN** a session's recorded groups contain none of the admin groups
- **THEN** the session is not staff

#### Scenario: The prefix is stripped before comparing

- **WHEN** the identity provider sends `/acme/acmealias-admins`, the group prefix is `/acme/`, and the admin groups are the default
- **THEN** the session is staff

#### Scenario: An empty list admits nobody

- **WHEN** the admin groups are configured as an empty list
- **THEN** no session is staff

#### Scenario: A configuration change applies to existing sessions

- **WHEN** the admin groups are changed and the service restarted while a staff session is open
- **THEN** the session's next request is evaluated against the new list

### Requirement: Staff sign in through the staff application on the staff hostname

The service SHALL sign people in to the staff surface through the staff OIDC client, with the
login, callback and logout routes under `/api/admin/auth/`, and SHALL validate the identity token
with the staff client as its audience.

A session established this way SHALL be marked as a staff-surface session and carried in a cookie
distinct from the customer console's. Its sign-in SHALL NOT create a user record or an account.

A sign-in by a person who is not staff SHALL still establish a staff-surface session, so the
person can be told who they are signed in as and why they are refused.

#### Scenario: A staff sign-in returns to the staff console

- **WHEN** a person completes sign-in through the staff application
- **THEN** a staff-surface session is established and the browser returns to the staff console

#### Scenario: A customer token is refused

- **WHEN** the staff callback receives an identity token issued for the customer console's client
- **THEN** sign-in fails and no session is established

#### Scenario: Staff sign-in creates no account

- **WHEN** a person who has never used the customer console signs in to the staff surface
- **THEN** no user record and no account exist for them afterwards

### Requirement: Staff and customer sessions do not stand in for each other

The management API under `/api/v1/` SHALL refuse a staff-surface session as unauthenticated, and
the staff API under `/api/admin/` SHALL refuse a customer-console session as unauthenticated.

#### Scenario: A staff session on the customer API

- **WHEN** a request to `/api/v1/me` presents a staff-surface session
- **THEN** the service responds `401 Unauthorized`

#### Scenario: A customer session on the staff API

- **WHEN** a request to `/api/admin/domains` presents a customer-console session
- **THEN** the service responds `401 Unauthorized`

### Requirement: The staff API answers only on the staff hostname

Every route under `/api/admin/` SHALL respond `404 Not Found` unless the request's host is the
configured staff host, and SHALL respond `404 Not Found` on every host when no staff host is
configured.

#### Scenario: The staff API on the customer hostname

- **WHEN** a request to `/api/admin/domains` arrives with the customer console's host
- **THEN** the service responds `404 Not Found`

#### Scenario: No staff surface configured

- **WHEN** no staff host is configured and any `/api/admin/` path is requested
- **THEN** the service responds `404 Not Found`

### Requirement: The staff API refuses non-staff and is read-only

Every staff data route SHALL require a staff-surface session that is staff, responding
`403 Forbidden` to a staff-surface session that is not. The staff identity route SHALL answer any
staff-surface session, stating whether it is staff, the groups it was signed in with, and the
configured admin groups.

The staff API SHALL offer no state-changing operation other than signing out.

#### Scenario: A non-staff session reads its own identity

- **WHEN** a staff-surface session that is not staff requests `/api/admin/me`
- **THEN** the response states it is not staff and lists its groups and the admin groups

#### Scenario: A non-staff session reads data

- **WHEN** a staff-surface session that is not staff requests `/api/admin/domains`
- **THEN** the service responds `403 Forbidden`

#### Scenario: No write route exists

- **WHEN** the staff API's routes are enumerated
- **THEN** every route other than sign-out accepts only `GET`

### Requirement: The customer identity states whether the caller is staff

The customer console's identity response SHALL state whether the caller is staff and, only when the
caller is staff and a staff host is configured, the address of the staff console. The address SHALL
be the origin of the configured staff redirect URL.

#### Scenario: A staff member's identity

- **WHEN** a staff member requests `/api/v1/me` and the staff host is `admin.localhost` with redirect URL `http://admin.localhost/api/admin/auth/callback`
- **THEN** the response states `staff` true and the staff console address `http://admin.localhost`

#### Scenario: A non-staff identity carries no address

- **WHEN** a person who is not staff requests `/api/v1/me`
- **THEN** the response states `staff` false and carries no staff console address

#### Scenario: No staff surface, no address

- **WHEN** a staff member requests `/api/v1/me` and no staff host is configured
- **THEN** the response carries no staff console address

### Requirement: Every staff data read is recorded before it is served

Each request to a staff data route SHALL append one record naming the staff member's subject,
display name and groups, the view read, the parameters it was read with, the domain, account or
person it concerned where it concerned one (a domain together with its account), the number of rows
returned, and the time.

The record SHALL be written in the same transaction as the read. If it cannot be written, the read
SHALL fail and no data SHALL be returned.

The records SHALL be append-only to the application, SHALL NOT be written into any account's audit
trail, SHALL NOT be readable through `/api/v1/`, and SHALL be readable by every staff member through
the staff API.

#### Scenario: A list read is recorded once

- **WHEN** a staff member reads one page of the domains list
- **THEN** exactly one record is appended naming them, the view and the parameters

#### Scenario: A drill-down names its subject

- **WHEN** a staff member reads one account's members
- **THEN** the record names that account

#### Scenario: A domain read names the domain and its account

- **WHEN** a staff member opens one domain
- **THEN** the record names that domain and its account

#### Scenario: An unrecordable read is not served

- **WHEN** the record for a staff read cannot be written
- **THEN** the request fails and returns no data

#### Scenario: No account sees the record

- **WHEN** a member of an account reads that account's audit trail after a staff member viewed the account
- **THEN** no entry about the staff read is returned

#### Scenario: Records cannot be altered

- **WHEN** the application attempts to update or delete a staff read record
- **THEN** the attempt is refused

### Requirement: Staff reads exclude secrets, addresses and change payloads

No staff API response SHALL contain a challenge value or its digest, an API key or its identifier, a node
address, a client IP address, the before or after state of an audit entry, a session identifier, or
an invitation token.

#### Scenario: Responses carry no excluded field

- **WHEN** every staff data route is read against a database holding challenges, keys, nodes, interactions with client addresses and audit entries with state
- **THEN** none of the excluded values appears in any response
