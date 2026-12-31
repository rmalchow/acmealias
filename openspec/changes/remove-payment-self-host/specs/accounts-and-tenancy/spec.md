## MODIFIED Requirements

### Requirement: An account is either personal or team, and neither becomes the other

Every account SHALL have a kind, fixed at creation, of either `personal` or
`team`. The service SHALL refuse any change of kind after creation.

A user SHALL own at most one personal account, and any number of team accounts.
The limit SHALL be enforced by the datastore rather than only by the service.

A personal account SHALL hold no members other than its owner, and SHALL NOT be
transferable. A team account SHALL be created by naming it, without any further
condition, MAY hold other members, and MAY be transferred to another user.

Neither kind SHALL be subject to a limit on the number of projects it holds.

#### Scenario: A second personal account is refused

- **WHEN** a user who already owns a personal account creates another
- **THEN** the creation is refused and the existing account is unaffected

#### Scenario: Team accounts are not limited

- **WHEN** a user who owns a personal account and several team accounts creates another
- **THEN** it is created

#### Scenario: A team account is created by naming it

- **WHEN** a user permitted to create accounts supplies a name and a slug
- **THEN** a team account is created with them as its owner, and no amount or other condition is asked for

#### Scenario: A personal account holds as many projects as a team account

- **WHEN** a personal account creates projects beyond any number a team account holds
- **THEN** they are created

#### Scenario: A personal account cannot be transferred

- **WHEN** a transfer of a personal account is requested
- **THEN** it is refused, and the owner is unchanged

#### Scenario: A transfer never produces a second personal account

- **WHEN** a transfer would leave the recipient owning two personal accounts
- **THEN** it is refused

#### Scenario: Kind is immutable

- **WHEN** a request attempts to change an account's kind
- **THEN** it is refused

## ADDED Requirements

### Requirement: A team account works unless the operator has suspended it

Whether an account works SHALL be decided in one place, from the account's kind and
whether the operator of the service has suspended it.

A personal account SHALL always be usable. A team account SHALL be usable unless it
is suspended by the operator.

While a team account is suspended:

- no member, its owner included, SHALL be able to select it;
- its account-scoped management routes SHALL be refused;
- it SHALL remain listed for its members, marked as suspended.

A refusal on these grounds SHALL be reported as a refusal by the operator, SHALL NOT
suggest that anything the account's members do will lift it, and SHALL NOT be
reported as a payment being required.

#### Scenario: A suspended team account cannot be selected

- **WHEN** any member, including the owner, selects a suspended team account
- **THEN** selection is refused and the account is reported as suspended by the operator

#### Scenario: A suspended team account stays visible

- **WHEN** a member of a suspended team account lists the accounts they may act in
- **THEN** it is listed and marked as suspended

#### Scenario: An unsuspended team account works

- **WHEN** a team account has not been suspended
- **THEN** it is usable, and no interface reports it as suspended

#### Scenario: A personal account is not stopped by suspension

- **WHEN** a personal account is selected
- **THEN** it is usable

## REMOVED Requirements

### Requirement: A personal account is limited by a project quota; a team account is limited by its balance

**Reason**: The quota existed so that a paid team account offered something a free personal account
did not. With team accounts free to create, it limits nobody who wants more.
**Migration**: None. `PICOALIAS_PROJECT_QUOTA` is ignored if still set; personal accounts hold any
number of projects.

### Requirement: Credit is added through a checkout that records a real charge

**Reason**: The service no longer has a balance, a checkout or any notion of payment.
**Migration**: None. Create a team account with `POST /api/v1/accounts {slug, name}` or
`adminctl account create --slug --name --owner`. Existing `account.checkout` audit entries are kept.

### Requirement: A team account works only while it is funded, where funding is real

**Reason**: There is no funding. Its only surviving content, operator suspension, is restated in
"A team account works unless the operator has suspended it".
**Migration**: `PICOALIAS_MONETIZED` is ignored if still set. The `accounts.credits` column is dropped
by migration `000013`.
