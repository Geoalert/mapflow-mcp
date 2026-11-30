# Mapflow MCP OAuth configuration

[baseline.json](baseline.json) records the expected settings for the shared Keycloak 26 deployment. Review changes to it alongside the MCP release or realm change. The environment entries supply the public issuer components and MCP resource URL. The rest of the file applies to both staging (dev) and duty.

## Check an environment

From the repository root, install dependencies with `bun install --frozen-lockfile`. Run either command with `staging` or `duty`.

```sh
bun ops/keycloak/check.ts staging --public
bun ops/keycloak/check.ts staging
```

The public check reads both OAuth discovery documents. The full check also reads Keycloak Admin REST. Supply a short-lived admin **access token** through the environment variable `KEYCLOAK_ADMIN_TOKEN` from your approved credential mechanism. The identity needs read access to realm default/optional scopes, clients, client scopes, protocol mappers and registration-policy components in the target realm. A successful master-console browser login does not populate this variable. MCP user tokens and the server exchange client's secret serve different purposes.

Exit 0 means the checked settings match, 1 indicates configuration differences, and 2 means the check could not complete (for example an expired credential, a 403, or an unavailable endpoint). All requests are GETs. Public requests carry no admin credentials. The script compares named objects and selected fields in memory. Git contains no realm export, generated client registrations, client secrets or tokens.

## What the settings preserve

| Setting | Operational reason |
|---|---|
| Confidential server client, Standard Token Exchange V2, PKCE S256 | The MCP exchanges a logged-in user's token for the Mapflow API. Direct grants, implicit flow and service-account roles are disabled. The secret is provisioned separately per environment. |
| Shared MCP scope with audience mappers for the resource URL and server client ID | Allows a host registered via DCR to delegate to the MCP. The API audience belongs on the exchange client's dedicated scope. In the JSON, dollar-prefixed names refer to the selected environment or exchange client. |
| Realm-level Optional MCP scope, email and offline access assignments | A ChatGPT registration can omit its scope list. Codex can request additional scopes on reconnect. Existing registrations may retain old assignments after realm defaults change. |
| Anonymous registration policies | Allow the requested scopes and realm defaults. Verify redirect hosts while accepting registration requests from user workstations. Keep consent, limited scope and the protocol-mapper restriction enabled. The check verifies presence of the protocol-mapper restriction; its internal type allowlist is outside this baseline. |
| Narrow discovery on the issuer host | Codex can register using the advertised scopes. Its public client requires token authentication method `none`. The protected-resource document points back to the matching realm. |

Realm Optional affects newly created OIDC clients throughout that realm. Review the realm-wide impact before manually changing this setting. Client default-scope checks allow unrelated assignments. The dedicated mapper check requires the API audience; the shared audience set and the tracked DCR host/scope allowlists are compared exactly. History, existing static clients' redirect URIs, realm session lifetimes and unrelated applications are outside this check.

## Verify behavior after a change

1. Connect a fresh Codex CLI and Claude client using only the environment's `resource` URL. Sign in as a Mapflow user, list tools and call `get-limits`. Record the client/version and environment. A successful discovery check alone does not exercise token exchange.
2. Check the ChatGPT registration case that omits the OAuth `scope` field. The new registration should inherit optional `mapflow:mcp`; authorization with `openid email offline_access mapflow:mcp` should reach login or consent. Delete temporary test registrations you created.
3. Check Codex reauthorization with the complete scope set after expiry of an isolated test session. Verify the read-only tool works again. Record manual re-login and transparent refresh separately. Preserve shared realm timeouts.

When counts or policies differ, inspect the indicated realm in the admin console. Change the desired configuration in Git only after deciding the new behavior is intended, then rerun both the configuration check and the relevant client scenario.
