# Mapflow MCP Server

This project is mcp server for mapflow.ai api

## Main rules

- Use context7 to get actual mcp sdk docs
- Use context7 to get actual zod docs
- Always use context7 if you work with some library or framework
- Use context7 to get actual biome docs
- Always run `bun validate` to check code style and linter issues after modifying code

## Fixing linter issues

1. When writing or modifying code, if linter(biome) errors occur — fix them first.
2. After successfully fixing each linter error:
   - Add a short description of the correct coding practice that prevents this error.
   - Append this description to the `AGENTS.md` file to the 'Known issues' section in the following format:
     ```
     ## Known issues
     ...
     - short explanation of the correct way to write code
     ```
3. Do not duplicate existing entries in 'Known issues'.
4. Keep all descriptions concise, clear, and focused on how to write code correctly according to the linter rules.
   Important Note:
   > These rules only apply to linter (biome) errors and do not cover logical or business logic errors.

## Known issues

- Check character codes directly when rejecting control characters in filenames.
- Use type-only imports (e.g., `import type { Foo }`) when `verbatimModuleSyntax` is enabled to satisfy TypeScript’s module rules.
- Prefer `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js` instead of the deprecated `Server` import.
- Write a callback that assigns with a block body (`(m) => { m.x = 1; }`), not as an expression (`(m) => (m.x = 1)`), to satisfy `noAssignInExpressions`.

## Keeping MCP OAuth settings current

- When changing OAuth discovery, dynamic client registration (DCR), token exchange, or realm settings, compare the affected environment with [the expected staging and duty settings](ops/keycloak/baseline.json). Use the environment's own issuer, resource URL and realm. Update the reference in the same change when a configuration change is intentional.
- Inspect the public protected-resource and authorization-server discovery documents. Check the issuer, registration endpoint, advertised scopes, PKCE S256 and public client authentication method `none`. Use the Keycloak admin console or read-only Admin REST requests for settings that discovery does not expose.
- In the realm, check that `mapflow:mcp` is Optional for newly registered clients. Compare the anonymous registration policies (allowed scopes and callback hosts), the audience mappers on the shared scope, and the confidential exchange client's dedicated API audience and Standard Token Exchange V2 setting. Resolve the environment and client placeholders in the reference before comparing mapper values.
- For DCR changes, exercise a fresh registration both with explicit scopes and with the scope field omitted. After a login or exchange change, connect a fresh Codex CLI or Claude Code session using the environment's MCP URL, sign in, and call `get-limits`. For refresh changes, also check reauthorization with an expired test session.
- Record the environment, verification date, client and outcome in the change or QA task. Identify any settings or flows that still need verification. Keep tokens, client secrets and full realm exports out of the record.

## Logging

1. Use a logging library that writes to stderr or files
2. For JavaScript, be especially careful - console.log() writes to stdout by default

```ts
// ❌ Bad (STDIO)
console.log("Server started");

// ✅ Good (STDIO)
console.error("Server started"); // stderr is safe
```
​


## Bun

Default to using Bun instead of Node.js.

- Use `bun <file>` instead of `node <file>` or `ts-node <file>`
- Use `bun test` instead of `jest` or `vitest`
- Use `bun build <file.html|file.ts|file.css>` instead of `webpack` or `esbuild`
- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`
- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`
- Bun automatically loads .env, so don't use dotenv.

APIs

- `Bun.serve()` supports WebSockets, HTTPS, and routes. Don't use `express`.
- `bun:sqlite` for SQLite. Don't use `better-sqlite3`.
- `Bun.redis` for Redis. Don't use `ioredis`.
- `Bun.sql` for Postgres. Don't use `pg` or `postgres.js`.
- `WebSocket` is built-in. Don't use `ws`.
- Prefer `Bun.file` over `node:fs`'s readFile/writeFile
- Bun.$`ls` instead of execa.

Testing

Use `bun test` to run tests.

```ts#index.test.ts
import { test, expect } from "bun:test";

test("hello world", () => {
  expect(1).toBe(1);
});
```

For more information, read the Bun API docs in `node_modules/bun-types/docs/**.md`.

