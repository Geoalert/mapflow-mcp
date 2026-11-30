import { expect, test } from "bun:test";
import baseline from "./baseline.json";
import { audit } from "./check.ts";

const env = baseline.environments.staging;
const issuer = `${env.server}/realms/${env.realm}`;
const adminRoot = `${env.server}/admin/realms/${env.realm}/`;
const scope = "mapflow:mcp";
const client = "mapflow-mcp-test";

function fixture() {
	const named = (...items: string[]) => items.map((name) => ({ name }));
	const audience = (target: string, key: string) => ({
		protocol: "openid-connect",
		protocolMapper: "oidc-audience-mapper",
		config: {
			[key]: target,
			"access.token.claim": "true",
			"id.token.claim": "false",
			"introspection.token.claim": "true",
		},
	});
	const components =
		"components?type=org.keycloak.services.clientregistration.policy.ClientRegistrationPolicy";
	const documents: Record<string, unknown> = {
		"default-default-client-scopes": named("email"),
		"default-optional-client-scopes": named(scope, "offline_access"),
		[`clients?clientId=${client}`]: [{ id: "client-id", clientId: client }],
		"clients/client-id": {
			...baseline.exchangeClient.settings,
			attributes: baseline.exchangeClient.attributes,
		},
		"clients/client-id/default-client-scopes": named(
			"mapflow_permissions",
			scope,
			"email",
		),
		"clients/client-id/protocol-mappers/models": [
			audience("mapflow", "included.client.audience"),
		],
		"client-scopes": [{ name: scope, id: "scope-id" }],
		"client-scopes/scope-id": {
			protocol: "openid-connect",
			attributes: { "include.in.token.scope": "true" },
		},
		"client-scopes/scope-id/protocol-mappers/models": [
			audience(client, "included.client.audience"),
			audience(env.resource, "included.custom.audience"),
		],
		[components]: Object.entries(baseline.anonymousPolicies).map(
			([providerId, config]) => ({ providerId, config, subType: "anonymous" }),
		),
	};
	async function get(url: string, token?: string) {
		if (url.startsWith(adminRoot)) {
			expect(token).toBe("fixture");
			const key = url.slice(adminRoot.length);
			if (!(key in documents)) throw Error("Unexpected admin request");
			return documents[key];
		}
		expect(token).toBeUndefined();
		if (url.startsWith(`${new URL(env.resource).origin}/.well-known/`))
			return {
				resource: env.resource,
				authorization_servers: [issuer],
				scopes_supported: baseline.discovery.resourceScopes,
			};
		expect(url).toBe(
			`${new URL(env.server).origin}/.well-known/oauth-authorization-server/auth/realms/mapflow-staging`,
		);
		return {
			issuer,
			authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
			token_endpoint: `${issuer}/protocol/openid-connect/token`,
			jwks_uri: `${issuer}/protocol/openid-connect/certs`,
			registration_endpoint: `${issuer}/clients-registrations/openid-connect`,
			scopes_supported: baseline.discovery.authorizationScopes,
			token_endpoint_auth_methods_supported:
				baseline.discovery.tokenAuthMethods,
			code_challenge_methods_supported: ["S256"],
			grant_types_supported: baseline.discovery.grantTypes,
		};
	}
	return { documents, get, components };
}

test("matching configuration with scoped admin credentials", async () => {
	expect(await audit(env, fixture().get, "fixture")).toEqual([]);
});
test("reports missing Optional, a missing client and policies present only for authenticated registration", async () => {
	const { documents, get, components } = fixture();
	documents["default-optional-client-scopes"] = [];
	documents[`clients?clientId=${client}`] = [];
	documents[components] = [
		{ providerId: "trusted-hosts", subType: "authenticated", config: {} },
	];
	const result = await audit(env, get, "fixture");
	for (const fragment of [
		"scope realm assignment",
		"mapflow-mcp-test count",
		"anonymous.trusted-hosts count",
	])
		expect(result.some((line) => line.includes(fragment))).toBe(true);
});
test("rejects an extra audience on the shared scope", async () => {
	const { documents, get } = fixture();
	const path = "client-scopes/scope-id/protocol-mappers/models";
	documents[path] = [
		...(documents[path] as object[]),
		{
			protocol: "openid-connect",
			protocolMapper: "oidc-audience-mapper",
			config: {
				"included.client.audience": "mapflow",
				"access.token.claim": "true",
			},
		},
	];
	expect(
		(await audit(env, get, "fixture")).some((line) =>
			line.includes(" audiences:"),
		),
	).toBe(true);
});
