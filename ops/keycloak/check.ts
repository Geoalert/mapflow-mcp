import * as z from "zod";
import baseline from "./baseline.json";

type Env = (typeof baseline.environments)[keyof typeof baseline.environments];
type Value = string | boolean | string[] | undefined;
const object = z.record(z.string(), z.unknown());
const rows = z.array(object);
const names = z.array(z.object({ name: z.string() }));
const config = z.record(z.string(), z.array(z.string()));
const strings = z.record(z.string(), z.string());

async function read(url: string, token?: string) {
	const response = await fetch(url, {
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		redirect: "error",
		signal: AbortSignal.timeout(15000),
	}).catch(() => {
		throw new Error(`GET ${url}: connection failed or timed out`);
	});
	if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
	return response.json();
}

export async function audit(env: Env, get: typeof read, token?: string) {
	const errors: string[] = [];
	function equal(path: string, actual: Value, expected: Value) {
		const show = (v: Value) =>
			Array.isArray(v)
				? JSON.stringify([...v].sort())
				: (JSON.stringify(v) ?? "missing");
		if (show(actual) !== show(expected))
			errors.push(`${path}: expected ${show(expected)}, got ${show(actual)}`);
	}
	function requireNames(path: string, actual: string[], required: string[]) {
		for (const name of required)
			equal(`${path} includes ${name}`, actual.includes(name), true);
	}
	function unique(path: string, items: z.infer<typeof rows>) {
		equal(`${path} count`, String(items.length), "1");
		return items.length === 1 ? items[0] : undefined;
	}
	const issuer = `${env.server}/realms/${env.realm}`;
	const issuerUrl = new URL(issuer);
	const resource = new URL(env.resource);
	const auth = object.parse(
		await get(
			`${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerUrl.pathname}`,
		),
	);
	const metadata = object.parse(
		await get(
			`${resource.origin}/.well-known/oauth-protected-resource${resource.pathname}`,
		),
	);
	const d = baseline.discovery;
	for (const [key, expected] of Object.entries({
		issuer,
		authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
		token_endpoint: `${issuer}/protocol/openid-connect/token`,
		jwks_uri: `${issuer}/protocol/openid-connect/certs`,
		registration_endpoint: `${issuer}/clients-registrations/openid-connect`,
		scopes_supported: d.authorizationScopes,
		token_endpoint_auth_methods_supported: d.tokenAuthMethods,
		code_challenge_methods_supported: d.pkce,
		grant_types_supported: d.grantTypes,
	}))
		equal(`discovery.${key}`, auth[key] as Value, expected);
	equal("resource", metadata.resource as Value, env.resource);
	equal("authorization_servers", metadata.authorization_servers as Value, [
		issuer,
	]);
	equal(
		"resource scopes",
		metadata.scopes_supported as Value,
		d.resourceScopes,
	);
	if (!token) return errors;

	const admin = (path: string) =>
		get(`${env.server}/admin/realms/${env.realm}/${path}`, token);
	const listNames = async (path: string) =>
		names.parse(await admin(path)).map((x) => x.name);
	const c = baseline.exchangeClient,
		s = baseline.scope;
	const realmDefaults = await listNames("default-default-client-scopes");
	const realmOptional = await listNames("default-optional-client-scopes");
	requireNames(
		"realm defaults",
		realmDefaults,
		baseline.newClientScopes.default,
	);
	requireNames(
		"realm optional",
		realmOptional,
		baseline.newClientScopes.optional,
	);
	equal(
		"scope realm assignment",
		realmDefaults.includes(s.name)
			? "Default"
			: realmOptional.includes(s.name)
				? "Optional"
				: "None",
		s.realmAssignment,
	);

	const lookup = async (path: string, key: string, value: string) =>
		unique(
			value,
			rows.parse(await admin(path)).filter((x) => x[key] === value),
		);
	const client = await lookup(
		`clients?clientId=${encodeURIComponent(c.clientId)}`,
		"clientId",
		c.clientId,
	);
	const scope = await lookup("client-scopes", "name", s.name);
	const audienceValues: Record<string, string> = {
		$resource: env.resource,
		$exchangeClient: c.clientId,
		$apiAudience: c.apiAudience,
	};
	async function audiences(path: string, required: string[], exact: boolean) {
		const mappers = rows
			.parse(await admin(`${path}/protocol-mappers/models`))
			.filter((m) => m.protocolMapper === "oidc-audience-mapper");
		const actual: string[] = [];
		for (const m of mappers) {
			const attrs = strings.parse(m.config);
			const targets = [
				attrs["included.client.audience"],
				attrs["included.custom.audience"],
			].filter((t): t is string => !!t);
			actual.push(...targets);
			if (exact || targets.some((t) => required.includes(t))) {
				equal(
					`${path} audience protocol`,
					m.protocol as Value,
					"openid-connect",
				);
				for (const [key, v] of Object.entries(baseline.audiences.flags))
					equal(
						`${path} ${targets.join(",")} ${key}`,
						attrs[key] ?? "false",
						v,
					);
			}
		}
		if (exact) equal(`${path} audiences`, actual, required);
		else requireNames(`${path} audiences`, actual, required);
	}
	if (client) {
		const path = `clients/${encodeURIComponent(z.string().parse(client.id))}`;
		// The list representation can omit attributes returned by the individual client endpoint.
		const details = object.parse(await admin(path));
		for (const [key, v] of Object.entries(c.settings))
			equal(`client.${key}`, details[key] as Value, v);
		const attrs = strings.parse(details.attributes ?? {});
		for (const [key, v] of Object.entries(c.attributes))
			equal(`client.${key}`, attrs[key], v);
		requireNames(
			"client default scopes",
			await listNames(`${path}/default-client-scopes`),
			c.requiredDefaultScopes,
		);
		await audiences(
			path,
			baseline.audiences.dedicatedRequired.map((k) =>
				z.string().parse(audienceValues[k]),
			),
			false,
		);
	}
	if (scope) {
		const path = `client-scopes/${encodeURIComponent(z.string().parse(scope.id))}`;
		const details = object.parse(await admin(path));
		equal("scope.protocol", details.protocol as Value, s.protocol);
		equal(
			"scope.include.in.token.scope",
			strings.parse(details.attributes ?? {})["include.in.token.scope"],
			s["include.in.token.scope"],
		);
		await audiences(
			path,
			baseline.audiences.shared.map((k) => z.string().parse(audienceValues[k])),
			true,
		);
	}
	const policies = rows
		.parse(
			await admin(
				"components?type=org.keycloak.services.clientregistration.policy.ClientRegistrationPolicy",
			),
		)
		.filter((p) => p.subType === "anonymous");
	for (const [provider, expected] of Object.entries(
		baseline.anonymousPolicies,
	)) {
		const policy = unique(
			`anonymous.${provider}`,
			policies.filter((p) => p.providerId === provider),
		);
		if (!policy) continue;
		const settings = config.parse(policy.config ?? {});
		for (const [key, v] of Object.entries(expected))
			equal(`anonymous.${provider}.${key}`, settings[key], v);
	}
	return errors;
}

if (import.meta.main) {
	const [name, mode, ...extra] = Bun.argv.slice(2);
	if (
		(name !== "staging" && name !== "duty") ||
		(mode !== undefined && mode !== "--public") ||
		extra.length
	) {
		console.error("Usage: bun ops/keycloak/check.ts <staging|duty> [--public]");
		process.exit(2);
	}
	const token =
		mode === "--public" ? undefined : process.env.KEYCLOAK_ADMIN_TOKEN;
	if (!token && mode !== "--public") {
		console.error(
			"Full check requires KEYCLOAK_ADMIN_TOKEN. Use --public for discovery only.",
		);
		process.exit(2);
	}
	try {
		const drift = await audit(baseline.environments[name], read, token);
		const label =
			mode === "--public"
				? "public discovery only"
				: "public discovery and Keycloak configuration";
		console.error(`${name} (${label}): ${drift.length} differences`);
		for (const line of drift) console.error(line);
		process.exitCode = drift.length ? 1 : 0;
	} catch (error) {
		console.error(
			"Check incomplete:",
			error instanceof Error ? error.message : "read failed",
		);
		process.exitCode = 2;
	}
}
