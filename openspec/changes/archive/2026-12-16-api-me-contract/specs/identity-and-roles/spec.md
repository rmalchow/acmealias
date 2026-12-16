## ADDED Requirements

### Requirement: The signed-in person is readable at the account contract path

The service SHALL answer `GET /api/me` with the signed-in person's account, in the shape the shared account contract fixes (picorules/api-account.md, section 1): `id`, `username`, `email`, `email_verified`, `display_name`, `given_name`, `family_name`, `avatar_url`, `language` and `brand`. `brand` SHALL carry `wordmark`, `logo_url`, `accent` and `background_url`. Field names SHALL NOT be renamed. A field the service holds no value for SHALL take the contract default: `""` for names and email where unset, `null` for `avatar_url`, `logo_url` and `background_url`, `false` for `email_verified` unless the identity source asserts it, and the default language for `language`.

The `accent` SHALL be a lower-case `#rrggbb` value. Where an app sets no accent, the `accent` SHALL be the built-in blue `#0b5cad`, and SHALL NOT be an empty string.

The path SHALL be answered beside `GET /api/v1/me`, which SHALL keep its own shape and path.

#### Scenario: A signed-in person receives the full shape

- **WHEN** a signed-in person requests `GET /api/me`
- **THEN** the response is `200 OK` with every field named above, `id` is the person's stable identifier, and `brand.accent` is a lower-case `#rrggbb` value

#### Scenario: A person with a stored address receives it

- **WHEN** the person's address was recorded at sign-in
- **THEN** `email` carries that address and `email_verified` is `false`, because the identity source does not assert verification

#### Scenario: A person with no stored name receives empty names

- **WHEN** the service holds no given or family name for the person
- **THEN** `given_name` and `family_name` are `""` and `avatar_url` is `null`

#### Scenario: Nobody signed in is refused

- **WHEN** a request without a session is made to `GET /api/me`
- **THEN** the service responds `401 Unauthorized`

#### Scenario: The existing path is unchanged

- **WHEN** a signed-in person requests `GET /api/v1/me`
- **THEN** the response keeps its existing fields (`subject`, `displayName`, `groups`, `roles`, `permissions`) and gains none of the contract fields

### Requirement: The account contract path offers no profile edits

The service SHALL NOT accept `PATCH /api/me`. Because no field the contract lets a user change is editable through the service, the route SHALL answer `405 Method Not Allowed`, and its `Allow` header SHALL name `GET`.

#### Scenario: A profile change is refused as not offered

- **WHEN** a signed-in person sends `PATCH /api/me` with a `display_name`
- **THEN** the service responds `405 Method Not Allowed`, `Allow` is `GET`, and nothing is changed
