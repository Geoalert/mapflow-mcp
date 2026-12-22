// Mapflow Interactive's tools, wire-hygiene invariants, and OpenAPI parity checks against openapi-v2.json.

import { afterEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readInteractiveConfig } from "../interactive/index.js";
import { wordNext } from "../interactive/next.js";
import { CARDS, PROSE } from "../interactive/prose.js";
import { interactiveTools, ROUTES } from "../interactive/tools.js";
import { createMapflowClient } from "../mapflow-client.js";
import { createServer } from "../mcp-server.js";

const FIXTURES = new URL("./fixtures/interactive/", import.meta.url);
const fixture = async (name: string) =>
	JSON.parse(await Bun.file(new URL(name, FIXTURES)).text());

type Json = Record<string, unknown>;

let client: Client | undefined;
afterEach(async () => {
	await client?.close();
	client = undefined;
});

async function connect(fewshot: boolean) {
	const interactive = readInteractiveConfig({
		MAPFLOW_INTERACTIVE_URL: "https://interactive.example.test",
		MAPFLOW_INTERACTIVE_FEWSHOT: fewshot ? "1" : "0",
	});
	const api = createMapflowClient("test-token");
	const server = createServer({
		getClient: () => api,
		interactive,
		credentials: "test-token",
	});
	client = new Client({ name: "texts-test", version: "1" });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await server.connect(b);
	await client.connect(a);
	return client;
}

function resolve(schema: unknown, defs: Json): Json {
	let s = schema as Json;
	while (s && typeof s === "object" && typeof s.$ref === "string") {
		const { $ref, ...rest } = s;
		s = {
			...(defs[($ref as string).split("/").pop() as string] as Json),
			...rest,
		};
	}
	return s;
}

// --- The tools ---

for (const variant of ["sam3", "fewshot"] as const) {
	test(`interactive tool surface & wire-hygiene invariants (${variant})`, async () => {
		const c = await connect(variant === "fewshot");
		const listed = (await c.listTools()).tools;
		const ours = new Map(
			interactiveTools(variant === "fewshot").map((t) => [t.name, t]),
		);
		const mine = listed.filter((t) => ours.has(t.name));
		expect(mine.length).toBe(ours.size);
		expect(ours.has("audit-points")).toBe(variant === "fewshot");
		expect(ours.has("filter")).toBe(false);
		expect(ours.has("changes")).toBe(false);
		expect(ours.has("review")).toBe(false);
		for (const tool of listed) {
			expect(tool.title?.length ?? 0).toBeGreaterThan(0);
			expect(tool.description?.length ?? 0).toBeGreaterThan(0);
			expect(tool.description).not.toContain("\n    ");
			expect(tool.annotations).toMatchObject({
				readOnlyHint: expect.any(Boolean),
				destructiveHint: expect.any(Boolean),
				idempotentHint: expect.any(Boolean),
				openWorldHint: expect.any(Boolean),
			});
			const schemaText = JSON.stringify(tool.inputSchema);
			// Zod v4 z.tuple() emits JSON Schema 2020-12 prefixItems without items, causing OpenAI/Codex CLI to drop tools
			expect(schemaText).not.toContain('"prefixItems"');
			expect(schemaText).not.toContain('"additionalProperties":true');
			if (ours.has(tool.name)) expect(tool.outputSchema).toBeUndefined();
		}
	});

	test(`instructions stay within host budget and prompts render cleanly (${variant})`, async () => {
		const c = await connect(variant === "fewshot");
		const instr = c.getInstructions() ?? "";
		expect(instr.length).toBeGreaterThan(500);
		expect(instr.length).toBeLessThan(4096);
		expect(instr).not.toContain("My data page first");
		const prompts = (await c.listPrompts()).prompts;
		expect(prompts.map((p) => p.name).sort()).toEqual([
			"find-objects",
			"polish-results",
		]);
		for (const prompt of prompts) {
			expect(prompt.title?.length ?? 0).toBeGreaterThan(0);
			expect(prompt.description?.length ?? 0).toBeGreaterThan(0);
			const base = (await c.getPrompt({ name: prompt.name, arguments: {} }))
				.messages[0]?.content as { type: string; text: string };
			expect(base.type).toBe("text");
			expect(base.text.length).toBeGreaterThan(200);
			const asked = (
				await c.getPrompt({
					name: prompt.name,
					arguments: { task: "count the cars" },
				})
			).messages[0]?.content as { text: string };
			expect(asked.text).toContain("count the cars");
			expect(asked.text).toContain(base.text);
		}
	});
}

test("add-image describes provider sources, pricing, and GeoJSON support", () => {
	const tool = interactiveTools(false).find(
		(candidate) => candidate.name === "add-image",
	);
	const sessions = interactiveTools(false).find(
		(candidate) => candidate.name === "list-sessions",
	);
	expect(tool?.description).toContain("provider");
	expect(tool?.description).toContain("quote-image");
	expect(tool?.description).toContain("confirmPrice");
	expect(tool?.description).toContain("5 km²");
	expect(tool?.inputSchema.provider).toBeDefined();
	expect(tool?.inputSchema.zoom).toBeDefined();
	expect(tool?.inputSchema.aoi).toBeDefined();
	expect(tool?.inputSchema.geometryId).toBeDefined();
	expect(sessions?.description).toContain("session");
});

test("every next is worded cleanly without undefined placeholders", async () => {
	const cases: { next: unknown; words: string }[] =
		await fixture("next-steps.json");
	expect(cases.length).toBeGreaterThanOrEqual(50);
	for (const c of cases) {
		const words = wordNext(c.next);
		expect(typeof words === "string" || Array.isArray(words)).toBe(true);
		const flat = Array.isArray(words) ? words.join(" ") : String(words);
		expect(flat.length).toBeGreaterThan(0);
		expect(flat).not.toContain("undefined");
	}
});

test("eval scenario files cover the four paths and name joint MCP tools", async () => {
	const scenarioDir = new URL(
		"../../evals/scenarios/",
		import.meta.url,
	).pathname.replace(/^\/([A-Za-z]:)/, "$1");
	const files: string[] = [];
	for await (const file of new Bun.Glob("*.yaml").scan({
		cwd: scenarioDir,
		onlyFiles: true,
	}))
		files.push(file);
	files.sort();
	expect(files).toEqual([
		"10-path1-routing.yaml",
		"20-path2a-polish.yaml",
		"30-path2b-refit-compose.yaml",
		"40-path3-interactive-direct.yaml",
	]);

	type Scenario = {
		id?: unknown;
		title?: unknown;
		turns?: unknown;
		tools?: unknown;
		checks?: unknown;
	};
	const ids = new Set<string>();
	const paths = new Set<string>();
	const referencedTools = new Set<string>();
	const addConstraintTools = (value: unknown) => {
		if (!value || typeof value !== "object" || Array.isArray(value)) return;
		const constraints = value as Record<string, unknown>;
		for (const key of ["must", "must_not", "order"]) {
			const names = constraints[key];
			if (Array.isArray(names))
				for (const name of names)
					if (typeof name === "string") referencedTools.add(name);
		}
		const maximum = constraints.max;
		if (maximum && typeof maximum === "object" && !Array.isArray(maximum))
			for (const name of Object.keys(maximum)) referencedTools.add(name);
	};

	for (const file of files) {
		const text = await Bun.file(`${scenarioDir}/${file}`).text();
		const suite = Bun.YAML.parse(text) as {
			class?: unknown;
			doors?: unknown;
			manual?: unknown;
			writes?: unknown;
			scenarios?: Scenario[];
		};
		expect(typeof suite.class).toBe("string");
		expect(suite.doors).toEqual(["joint"]);
		expect(suite.manual).toBe(true);
		expect(typeof suite.writes).toBe("boolean");
		expect(Array.isArray(suite.scenarios)).toBe(true);
		for (const scenario of suite.scenarios ?? []) {
			expect(typeof scenario.id).toBe("string");
			expect(typeof scenario.title).toBe("string");
			expect(Array.isArray(scenario.turns)).toBe(true);
			expect((scenario.turns as unknown[]).length).toBeGreaterThan(0);
			if (typeof scenario.id === "string") {
				expect(ids.has(scenario.id)).toBe(false);
				ids.add(scenario.id);
				for (const path of ["path1", "path2a", "path2b", "path3"])
					if (scenario.id.startsWith(path)) paths.add(path);
			}
			addConstraintTools(scenario.tools);
			for (const turn of Array.isArray(scenario.turns) ? scenario.turns : []) {
				if (typeof turn === "string") {
					expect(turn.trim().length).toBeGreaterThan(0);
				} else if (turn && typeof turn === "object") {
					const t = turn as { prompt?: unknown; tools?: unknown };
					expect(typeof t.prompt).toBe("string");
					if ("tools" in t) addConstraintTools(t.tools);
				} else {
					throw new Error(`Invalid turn in ${file}`);
				}
			}
			for (const check of Array.isArray(scenario.checks)
				? scenario.checks
				: []) {
				expect(check && typeof check === "object").toBe(true);
				const chk = check as {
					what?: unknown;
					op?: unknown;
					call?: unknown;
				};
				expect(typeof chk.what).toBe("string");
				expect(typeof chk.op).toBe("string");
				if (typeof chk.call === "string") referencedTools.add(chk.call);
			}
		}
	}
	expect(paths).toEqual(new Set(["path1", "path2a", "path2b", "path3"]));
	const c = await connect(true);
	const serverTools = new Set(
		(await c.listTools()).tools.map((tool) => tool.name),
	);
	expect(
		[...referencedTools].filter((name) => !serverTools.has(name)).sort(),
	).toEqual([]);
});

test("add-image-confirm omits an absent balance", () => {
	for (const enoughCredits of [true, false]) {
		const words = String(
			wordNext({ step: "add-image-confirm", priceCredits: 20, enoughCredits }),
		);
		expect(words).not.toContain("None");
		expect(words).not.toContain("balance");
	}
});

test("the prose and the models' cards are non-empty", () => {
	const proseMap = PROSE as Record<string, string>;
	const cardsMap = CARDS as Record<string, Record<string, unknown>>;
	expect(Object.keys(proseMap).length).toBeGreaterThan(0);
	for (const key of Object.keys(proseMap))
		expect(typeof proseMap[key] === "string" && proseMap[key].length > 0).toBe(
			true,
		);
	expect(Object.keys(cardsMap).length).toBeGreaterThan(0);
	for (const key of Object.keys(cardsMap))
		expect(
			cardsMap[key] !== undefined && Object.keys(cardsMap[key]).length > 0,
		).toBe(true);
});

test("each tool takes at its route the arguments the app's OpenAPI names, and needs the ones it needs", async () => {
	const spec = await fixture("openapi-v2.json");
	const components = spec.components.schemas as Json;
	const byOperation = new Map<string, Json>();
	for (const [path, item] of Object.entries(spec.paths as Record<string, Json>))
		for (const [method, op] of Object.entries(item))
			byOperation.set((op as Json).operationId as string, {
				...(op as Json),
				method: method.toUpperCase(),
				path,
			});
	const ROUTE_ALIAS: Record<string, string> = {
		"apply-pending-edits": "changes",
	};
	const CLIENT_ONLY_ARGS: Record<string, string[]> = {
		"add-image": ["geometryId"],
		"quote-image": ["geometryId"],
	};
	const OMITTED_BACKEND_ARGS: Record<string, string[]> = {
		"start-session": ["client"],
		"save-layer": ["workflow"],
	};
	const STRICT_REQUIRED_ARGS: Record<string, string[]> = {
		"apply-pending-edits": ["action"],
	};
	for (const tool of interactiveTools(true, true)) {
		const opName = ROUTE_ALIAS[tool.name] ?? tool.name;
		const routes =
			tool.name === "image-status" ? [opName, "upload-status"] : [opName];
		const theirs = new Set<string>(CLIENT_ONLY_ARGS[tool.name] ?? []);
		const needed = new Set<string>(STRICT_REQUIRED_ARGS[tool.name] ?? []);
		for (const operation of routes) {
			const op = byOperation.get(operation) as Json;
			expect({ tool: tool.name, operation, found: !!op }).toEqual({
				tool: tool.name,
				operation,
				found: true,
			});
			const route =
				ROUTES[operation as keyof typeof ROUTES] ??
				ROUTES[tool.name as keyof typeof ROUTES];
			expect({
				operation,
				method: route.method as string,
				path: route.path as string,
			}).toEqual({
				operation,
				method: op.method as string,
				path: op.path as string,
			});
			for (const p of (op.parameters ?? []) as Json[]) {
				theirs.add(p.name as string);
				if (p.required && routes.length === 1 && p.name !== "run")
					needed.add(p.name as string);
			}
			const body = (
				(op.requestBody as Json | undefined)?.content as Json | undefined
			)?.["application/json"] as Json | undefined;
			if (body) {
				let schema = resolve(body.schema, components);
				const options = (schema.anyOf as Json[] | undefined)?.filter(
					(o) => o.type !== "null",
				);
				if (options?.[0]) schema = resolve(options[0], components);
				for (const k of Object.keys((schema.properties ?? {}) as Json))
					theirs.add(k);
				for (const k of (schema.required ?? []) as string[]) needed.add(k);
			}
		}
		for (const drop of OMITTED_BACKEND_ARGS[tool.name] ?? [])
			theirs.delete(drop);
		const mine = Object.keys(tool.inputSchema);
		const required = mine.filter(
			(k) =>
				!(
					tool.inputSchema[k] as unknown as { isOptional: () => boolean }
				).isOptional(),
		);
		expect({ tool: tool.name, arguments: mine.sort() }).toEqual({
			tool: tool.name,
			arguments: [...theirs].sort(),
		});
		expect({ tool: tool.name, required: required.sort() }).toEqual({
			tool: tool.name,
			required: [...needed].sort(),
		});
	}
});

test("Mapflow Interactive's files name no internal host", async () => {
	const internal =
		/idono\.work|mapflow-interactive-duty|minio-[a-z]+\.mapflow|\b10\.\d+\.\d+\.\d+\b|192\.168\./i;
	const glob = new Bun.Glob("**/*");
	for (const base of [
		"../interactive/",
		"./fixtures/interactive/",
		"../../evals/",
	]) {
		const dir = new URL(base, import.meta.url).pathname.replace(
			/^\/([A-Za-z]:)/,
			"$1",
		);
		for await (const path of glob.scan({ cwd: dir, onlyFiles: true })) {
			if (path.includes("vendor")) continue;
			if (/(^|\/)(data|results)\//.test(path)) continue;
			const text = await Bun.file(`${dir}/${path}`).text();
			expect({ path, internal: internal.exec(text)?.[0] }).toEqual({
				path,
				internal: undefined,
			});
		}
	}
});

test("widget supports multi-select objects, clicked points, and free-form feedback without hardcoded set-query", async () => {
	const dir = new URL("../interactive/card/", import.meta.url).pathname.replace(
		/^\/([A-Za-z]:)/,
		"$1",
	);
	const widgetJs = await Bun.file(`${dir}widget.js`).text();
	expect(widgetJs).toContain("kind: 'objects'");
	expect(widgetJs).toContain("kind: 'point'");
	expect(widgetJs).toContain("w-feedback-text");
	expect(widgetJs).toContain("toggleDraftDet");
	expect(widgetJs).toContain("toggleDraftPoint");
	expect(widgetJs).not.toContain("set-query");
	expect(widgetJs).not.toContain("and run again");
});

test("import-layer exposes file attachment, chat card meta, and drop-zone widget handler", async () => {
	const tool = interactiveTools(false).find((t) => t.name === "import-layer");
	expect(tool).toBeDefined();
	expect(tool?.inputSchema.file).toBeDefined();
	expect(tool?._meta).toMatchObject({
		"openai/fileParams": ["file"],
		"openai/outputTemplate": "ui://mapflow-interactive/card.html",
		"ui/resourceUri": "ui://mapflow-interactive/card.html",
	});
	expect(tool?.description).toContain("drag-and-drop");
	expect(String(wordNext({ step: "import-layer-send" }))).toContain(".geojson");
	const dir = new URL("../interactive/card/", import.meta.url).pathname.replace(
		/^\/([A-Za-z]:)/,
		"$1",
	);
	const widgetJs = await Bun.file(`${dir}widget.js`).text();
	expect(widgetJs).toContain("W.tool === 'import-layer'");
	expect(widgetJs).toContain("layerIntake");
	expect(widgetJs).toContain("ui/update-model-context");
	expect(widgetJs).toContain("ui/message");
});
