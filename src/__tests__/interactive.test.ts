// Mapflow Interactive's tools on this server against a fake app: each call goes to its route as the same user, the
// app's answer is said as the model reads it, a refusal is a tool error, and the card's page and `_meta` are there.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CARD_URI, resetCardPage } from "../interactive/card.js";
import { addressOf, TOOLSET } from "../interactive/client.js";
import {
	type InteractiveConfig,
	readInteractiveConfig,
	serverInstructions,
} from "../interactive/index.js";
import { PROSE } from "../interactive/prose.js";
import { ROUTES } from "../interactive/tools.js";
import { createMapflowClient } from "../mapflow-client.js";
import { createServer } from "../mcp-server.js";
import { apiFixture } from "./fixtures.js";

const APP = "https://interactive.example.test";
const MAPFLOW = "https://mapflow.example.test";
const originalFetch = globalThis.fetch;
type Seen = { url: URL; method: string; headers: Headers; body: unknown };
let seen: Seen[];
let answer: (
	url: URL,
	init?: RequestInit,
) => Response | Promise<Response> | undefined;
let client: Client | undefined;

const envelope = (
	result: Record<string, unknown>,
	more: Record<string, unknown> = {},
) => Response.json({ result, pictures: [], card: null, steps: null, ...more });

beforeEach(() => {
	seen = [];
	answer = () => undefined;
	resetCardPage();
	globalThis.fetch = mock(
		async (url: string | URL | Request, init?: RequestInit) => {
			const u = new URL(String(url));
			seen.push({
				url: u,
				method: init?.method ?? "GET",
				headers: new Headers(init?.headers),
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
			});
			const given = await answer(u, init);
			if (given) return given;
			if (u.origin === APP) return envelope({ ok: true });
			return Response.json(apiFixture(u));
		},
	) as unknown as typeof fetch;
});
afterEach(async () => {
	await client?.close();
	client = undefined;
	globalThis.fetch = originalFetch;
});

const config = (more: Record<string, string> = {}) =>
	readInteractiveConfig({
		MAPFLOW_INTERACTIVE_URL: APP,
		MAPFLOW_BASE_URL: MAPFLOW,
		...more,
	}) as InteractiveConfig;

/** A client of the server, with Mapflow Interactive's tools (`null`: without them). */
async function connect(interactive: InteractiveConfig | null = config()) {
	await client?.close();
	const api = createMapflowClient("test-token");
	const server = createServer({
		getClient: () => api,
		geometryOwner: "test-user",
		interactive: interactive ?? undefined,
		credentials: "test-token",
	});
	client = new Client({ name: "interactive-test", version: "1" });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await server.connect(b);
	await client.connect(a);
	return client;
}

const text = (result: unknown) =>
	((
		(result as { content?: { type: string; text?: string }[] }).content ?? []
	).find((c) => c.type === "text")?.text ?? "") as string;

test("off without MAPFLOW_INTERACTIVE_URL; an https address, or http on a loopback host", () => {
	expect(readInteractiveConfig({})).toBeUndefined();
	expect(
		readInteractiveConfig({
			MAPFLOW_INTERACTIVE_URL: `${APP}/`,
			MAPFLOW_BASE_URL: MAPFLOW,
		}),
	).toEqual({
		baseUrl: APP,
		timeoutMs: 60_000,
		fewshot: true,
		imageOrigins: [MAPFLOW],
	});
	expect(
		readInteractiveConfig({ MAPFLOW_INTERACTIVE_URL: "http://127.0.0.1:8300" })
			?.baseUrl,
	).toBe("http://127.0.0.1:8300");
	expect(() =>
		readInteractiveConfig({
			MAPFLOW_INTERACTIVE_URL: "http://interactive.example.test",
		}),
	).toThrow();
	expect(() =>
		readInteractiveConfig({ MAPFLOW_INTERACTIVE_URL: `${APP}/?k=1` }),
	).toThrow();
	expect(
		readInteractiveConfig({
			MAPFLOW_INTERACTIVE_URL: APP,
			MAPFLOW_INTERACTIVE_FEWSHOT: "0",
			MAPFLOW_INTERACTIVE_TIMEOUT_SECONDS: "90",
			MAPFLOW_INTERACTIVE_CARD_IMAGES:
				"https://a.example.test, https://b.example.test/x",
		}),
	).toEqual({
		baseUrl: APP,
		timeoutMs: 90_000,
		fewshot: false,
		imageOrigins: ["https://a.example.test", "https://b.example.test"],
	});
});

test("a call's path arguments fill its route, the rest go in the query of a GET and the body otherwise", () => {
	const wait = addressOf(APP, ROUTES.wait, { sid: "s4", timeout: 10 });
	expect(wait.url.href).toBe(
		`${APP}/api/agent/v2/sessions/s4/runs/latest?timeout=10`,
	);
	expect(
		addressOf(APP, ROUTES.wait, { sid: "s4", run: "r3" }).url.pathname,
	).toBe("/api/agent/v2/sessions/s4/runs/r3");
	const stats = addressOf(APP, ROUTES.stats, {
		sid: "s 4",
		by: ["cells", "area"],
		run: undefined,
	});
	expect(stats.url.href).toBe(
		`${APP}/api/agent/v2/sessions/s%204/stats?by=cells&by=area`,
	);
	const run = addressOf(APP, ROUTES.run, {
		sid: "s4",
		texts: ["tree"],
		thr: 0.3,
	});
	expect(run.url.pathname).toBe("/api/agent/v2/sessions/s4/runs");
	expect(JSON.parse(run.body as string)).toEqual({ texts: ["tree"], thr: 0.3 });
	expect(() => addressOf(APP, ROUTES.view, {})).toThrow("sid is required");
});

test("a tool calls its route as the user and answers as the model reads it", async () => {
	answer = (u) =>
		u.pathname === "/api/agent/v2/sessions/s4/runs"
			? envelope(
					{
						run: "r1",
						status: "ready",
						count: 3,
						next: { step: "wait", run: "r1" },
						query: { maskThr: 0.5 },
					},
					{
						pictures: [{ mimeType: "image/jpeg", data: "AAAA" }],
						card: { tool: "run", sid: "S123", run: "r1", card: 2, key: "k" },
						steps: "fewshot-steps",
						pictureUrl: `${APP}/agent/S123/img/p1.jpg`,
					},
				)
			: undefined;
	const c = await connect();
	const result = await c.callTool({
		name: "run",
		arguments: { sid: "s4", texts: ["tree"], thr: 0.3 },
	});
	const call = seen.find((s) => s.url.origin === APP) as Seen;
	expect(call.method).toBe("POST");
	expect(call.url.pathname).toBe("/api/agent/v2/sessions/s4/runs");
	expect(call.body).toEqual({
		texts: ["tree"],
		thr: 0.3,
		note: "",
		overview: true,
	});
	expect(call.headers.get("authorization")).toBe("Basic test-token");
	expect(call.headers.get("content-type")).toBe("application/json");
	expect(call.headers.get("x-interactive-toolset")).toBe(TOOLSET);
	expect(result.isError).toBeFalsy();
	const content = result.content as {
		type: string;
		text?: string;
		data?: string;
		mimeType?: string;
	}[];
	expect(JSON.parse(content[0]?.text as string)).toEqual({
		run: "r1",
		status: "ready",
		count: 3,
		next: 'wait(sid, run="r1", timeout=45) for the rest',
		query: { maskThr: 0.5 },
	});
	expect(content[1]).toEqual({
		type: "image",
		data: "AAAA",
		mimeType: "image/jpeg",
	});
	expect(content[2]).toEqual({
		type: "text",
		text: PROSE["fewshot-steps"] as string,
	});
	expect(result._meta).toEqual({
		"mapflow-interactive/widget": {
			tool: "run",
			sid: "S123",
			run: "r1",
			card: 2,
			key: "k",
		},
		"mapflow-interactive/image_url": `${APP}/agent/S123/img/p1.jpg`,
	});
});

test("Mapflow specialist models list with or without a session id", async () => {
	answer = (u) =>
		u.pathname === "/api/agent/v2/mapflow-models" && u.searchParams.has("sid")
			? envelope({
					models: [{ id: "buildings" }],
					next: { step: "mapflow-models" },
				})
			: envelope({ models: [], next: { step: "mapflow-models-none" } });
	const c = await connect();
	const withoutSid = await c.callTool({
		name: "mapflow-models",
		arguments: {},
	});
	const withSid = await c.callTool({
		name: "mapflow-models",
		arguments: { sid: "s4" },
	});
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(
		calls.map((s) => `${s.method} ${s.url.pathname}${s.url.search}`),
	).toEqual([
		"GET /api/agent/v2/mapflow-models",
		"GET /api/agent/v2/mapflow-models?sid=s4",
	]);
	expect(JSON.parse(text(withoutSid)).next).toContain(
		"No specialist models enabled here",
	);
	expect(JSON.parse(text(withSid)).next).toContain("run-mapflow-model(");
});

test("run-mapflow-model forwards tunings and defaults, and words its next step", async () => {
	let runNumber = 0;
	answer = (u) => {
		if (u.pathname !== "/api/agent/v2/sessions/s4/mapflow-runs")
			return undefined;
		runNumber += 1;
		return envelope(
			runNumber === 1
				? { run: "r8", status: "running", next: { step: "wait", run: "r8" } }
				: { run: "r9", status: "done", next: { step: "run-mapflow-model" } },
		);
	};
	const c = await connect();
	const running = await c.callTool({
		name: "run-mapflow-model",
		arguments: {
			sid: "s4",
			model: "buildings",
			dstRes: 0.25,
			params: { threshold: 0.35, min_area_m2: 15 },
			switches: { nms: false },
			timeout: 20,
			note: "finer resolution",
		},
	});
	const done = await c.callTool({
		name: "run-mapflow-model",
		arguments: { sid: "s4", model: "crowns" },
	});
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(calls.map((s) => `${s.method} ${s.url.pathname}`)).toEqual([
		"POST /api/agent/v2/sessions/s4/mapflow-runs",
		"POST /api/agent/v2/sessions/s4/mapflow-runs",
	]);
	expect(calls.map((s) => s.body)).toEqual([
		{
			model: "buildings",
			dstRes: 0.25,
			params: { threshold: 0.35, min_area_m2: 15 },
			switches: { nms: false },
			timeout: 20,
			note: "finer resolution",
		},
		{ model: "crowns", timeout: 40, note: "" },
	]);
	expect(JSON.parse(text(running))).toMatchObject({
		status: "running",
		next: 'wait(sid, run="r8", timeout=45) for the rest',
	});
	expect(JSON.parse(text(done))).toMatchObject({
		status: "done",
		next: expect.stringContaining("compare-runs(sid)"),
	});
});

test("run-mapflow-model rejects values outside its schema before calling the app", async () => {
	const c = await connect();
	for (const invalid of [
		{ dstRes: 0 },
		{ scale: 0 },
		{ scale: 9 },
		{ timeout: -1 },
		{ model: "" },
	]) {
		const result = await c.callTool({
			name: "run-mapflow-model",
			arguments: { sid: "s4", model: "buildings", ...invalid },
		});
		expect(result.isError).toBe(true);
	}
	expect(seen.filter((s) => s.url.origin === APP)).toHaveLength(0);
});

test("transform accepts enrichment and Overture operations and forwards their options", async () => {
	const c = await connect();
	const operations = [
		"buildings_heights",
		"buildings_classify",
		"forest_heights",
		"regularize_buildings",
		"overture_mask",
	];
	for (const op of operations) {
		const arguments_ =
			op === "overture_mask"
				? {
						sid: "s4",
						op,
						dstRes: 0.25,
						overtureLayer: "roads",
						overtureMode: "subtract",
					}
				: { sid: "s4", op };
		await c.callTool({ name: "transform", arguments: arguments_ });
	}
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(calls.map((s) => s.body)).toEqual([
		{
			op: "buildings_heights",
			overtureMode: "load",
			unit: "px",
			inAoi: false,
			iterations: 2,
			minIou: 0.8,
			note: "",
		},
		{
			op: "buildings_classify",
			overtureMode: "load",
			unit: "px",
			inAoi: false,
			iterations: 2,
			minIou: 0.8,
			note: "",
		},
		{
			op: "forest_heights",
			overtureMode: "load",
			unit: "px",
			inAoi: false,
			iterations: 2,
			minIou: 0.8,
			note: "",
		},
		{
			op: "regularize_buildings",
			overtureMode: "load",
			unit: "px",
			inAoi: false,
			iterations: 2,
			minIou: 0.8,
			note: "",
		},
		{
			op: "overture_mask",
			dstRes: 0.25,
			overtureLayer: "roads",
			overtureMode: "subtract",
			unit: "px",
			inAoi: false,
			iterations: 2,
			minIou: 0.8,
			note: "",
		},
	]);

	for (const invalid of [
		{ dstRes: 0 },
		{ overtureLayer: "railways" },
		{ overtureMode: "replace" },
		{ op: "overture" },
	]) {
		const result = await c.callTool({
			name: "transform",
			arguments: { sid: "s4", op: "overture_mask", ...invalid },
		});
		expect(result.isError).toBe(true);
	}
	expect(seen.filter((s) => s.url.origin === APP)).toHaveLength(5);
});

test("transform accepts snap_to_neighbors and forwards distance and unit", async () => {
	const c = await connect();
	await c.callTool({
		name: "transform",
		arguments: {
			sid: "s4",
			op: "snap_to_neighbors",
			distance: 1.5,
			unit: "m",
		},
	});
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(calls).toHaveLength(1);
	expect(calls[0]?.body).toEqual({
		op: "snap_to_neighbors",
		distance: 1.5,
		unit: "m",
		overtureMode: "load",
		inAoi: false,
		iterations: 2,
		minIou: 0.8,
		note: "",
	});
});

test("the joint instructions describe all four routing paths", () => {
	const text = serverInstructions(config()) ?? "";
	expect(text).toContain("Path 1 (Standard Processing");
	expect(text).toContain("Path 2A (Polish");
	expect(text).toContain("Path 2B (Re-fit");
	expect(text).toContain("Path 3 (Custom/unseen");
	expect(text).toContain("calculate-cost -> ask user confirmation");
	expect(text).toContain("add-image");
	expect(text).toContain("start-session");
});

test("add-image confirms its credit price and validates confirmPrice", async () => {
	answer = () =>
		envelope({
			confirm_required: true,
			next: {
				step: "add-image-confirm",
				priceCredits: 12,
				balance: 40,
				enoughCredits: true,
			},
		});
	const c = await connect();
	const confirmed = await c.callTool({
		name: "add-image",
		arguments: { mosaic: "m1", aoi: [1, 2, 3, 4], confirmPrice: 12 },
	});
	const call = seen.find((s) => s.url.origin === APP) as Seen;
	expect(call.method).toBe("POST");
	expect(call.url.pathname).toBe("/api/agent/v2/images");
	expect(call.body).toEqual({
		mosaic: "m1",
		aoi: [1, 2, 3, 4],
		confirmPrice: 12,
	});
	expect(JSON.parse(text(confirmed))).toEqual({
		confirm_required: true,
		next: "Tell the user this session costs 12 credits. Current balance: 40 credits. Wait for their explicit confirmation, then call add-image again with confirmPrice=12.",
	});

	for (const confirmPrice of [0, 1.5]) {
		const invalid = await c.callTool({
			name: "add-image",
			arguments: { mosaic: "m1", confirmPrice },
		});
		expect(invalid.isError).toBe(true);
	}
	expect(seen.filter((s) => s.url.origin === APP)).toHaveLength(1);
});

test("add-image forwards basemap providers, zoom, and GeoJSON AOIs", async () => {
	const c = await connect();
	const aois = [
		{ type: "Polygon", coordinates: [] },
		{ type: "MultiPolygon", coordinates: [] },
		{ type: "Feature", geometry: null, properties: {} },
		{ type: "FeatureCollection", features: [] },
		{ type: "GeometryCollection", geometries: [] },
	];
	for (const aoi of aois) {
		const result = await c.callTool({
			name: "add-image",
			arguments: { provider: "Mapbox", zoom: 20, aoi },
		});
		expect(result.isError).not.toBe(true);
	}
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(calls.map((call) => call.body)).toEqual(
		aois.map((aoi) => ({ provider: "Mapbox", zoom: 20, aoi })),
	);

	for (const invalid of [
		{ provider: "x".repeat(121) },
		{ provider: "Mapbox", zoom: 12 },
		{ provider: "Mapbox", zoom: 23 },
		{ provider: "Mapbox", zoom: 18.5 },
		{ provider: "Mapbox", aoi: [1, 2, 3] },
	]) {
		const result = await c.callTool({ name: "add-image", arguments: invalid });
		expect(result.isError).toBe(true);
	}
	expect(seen.filter((s) => s.url.origin === APP)).toHaveLength(aois.length);
});

test("image-status of an upload is its own route; start-session's cards are filled in", async () => {
	answer = (u) =>
		u.pathname === "/api/agent/v2/sessions"
			? envelope({
					sid: "s1",
					models: [{ name: "sam3", model_card: "sam3" }],
					next: {
						step: "start-session",
						copied: false,
						model: "SAM3",
						kind: null,
					},
				})
			: undefined;
	const c = await connect();
	await c.callTool({ name: "image-status", arguments: { upload: "u1" } });
	await c.callTool({
		name: "image-status",
		arguments: { image: "harbour-1.vrt", preview: true },
	});
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(
		calls.map((s) => `${s.method} ${s.url.pathname}${s.url.search}`),
	).toEqual([
		"GET /api/agent/v2/uploads/u1",
		"GET /api/agent/v2/images/harbour-1.vrt?preview=true&waitSeconds=15",
	]);
	const started = await c.callTool({
		name: "start-session",
		arguments: { image: "harbour-1.vrt" },
	});
	const data = JSON.parse(text(started));
	expect(Object.keys(data.models[0])).toEqual([
		"name",
		"finds",
		"well",
		"badly",
		"tunes",
	]);
	expect(data.next).toContain("view(sid)");
});

test("the app's refusal is the tool's error in its words; a busy app, a refused sign-in and a timeout say so", async () => {
	const c = await connect(
		config({ MAPFLOW_INTERACTIVE_TIMEOUT_SECONDS: "0.2" }),
	);
	answer = () =>
		Response.json(
			{ code: "not_found", message: "no session 's9'" },
			{ status: 404 },
		);
	const refused = await c.callTool({ name: "view", arguments: { sid: "s9" } });
	expect(refused.isError).toBe(true);
	expect(text(refused)).toBe("no session 's9'");
	answer = () =>
		Response.json(
			{ code: "limit", message: "20 sessions a day" },
			{ status: 429, headers: { "Retry-After": "60" } },
		);
	const busy = await c.callTool({
		name: "add-image",
		arguments: { mosaic: "m1", aoi: [1, 2, 3, 4] },
	});
	expect(JSON.parse(text(busy))).toEqual({
		code: "BUSY",
		message: "20 sessions a day",
	});
	answer = () => new Response("Sign in", { status: 401 });
	expect(
		JSON.parse(text(await c.callTool({ name: "list-sessions", arguments: {} })))
			.code,
	).toBe("AUTH_REJECTED");
	answer = (_, init) =>
		new Promise((_, reject) =>
			init?.signal?.addEventListener("abort", () =>
				reject(Object.assign(new Error("t"), { name: "TimeoutError" })),
			),
		);
	const late = JSON.parse(
		text(await c.callTool({ name: "wait", arguments: { sid: "s4" } })),
	);
	expect(late.code).toBe("TIMEOUT");
	expect(late.message).toContain("call wait(sid, run) for it");
});

test("an argument a tool doesn't take is rejected cleanly by strict schema validation", async () => {
	const c = await connect();
	const result = await c.callTool({
		name: "transform",
		arguments: { sid: "s4", op: "filter", min_area: 3 },
	});
	expect(result.isError).toBe(true);
	expect(seen.filter((s) => s.url.origin === APP)).toHaveLength(0);
});

test("the card: its page from the app's address, its sandbox's domains, and on list-mosaics", async () => {
	const c = await connect();
	const resources = (await c.listResources()).resources;
	expect(resources.map((r) => r.uri)).toEqual(
		expect.arrayContaining([CARD_URI, "ui://mapflow/upload.html"]),
	);
	const read = await c.readResource({ uri: CARD_URI });
	const page = read.contents[0] as {
		text: string;
		mimeType: string;
		_meta: Record<string, unknown>;
	};
	expect(page.mimeType).toBe("text/html;profile=mcp-app");
	expect(page.text).toContain(
		`{"base":"${APP}","brand":"Mapflow interactive","platform":true}`,
	);
	expect(page.text).toContain("Leaflet 1.9.4");
	expect(page.text).toContain("W.tool === 'run-mapflow-model'");
	expect(page.text).not.toContain("url(images/");
	expect(page._meta.ui).toEqual({
		csp: { connectDomains: [APP], resourceDomains: [APP, MAPFLOW] },
		prefersBorder: true,
	});
	const tools = (await c.listTools()).tools;
	expect(tools.find((t) => t.name === "run-mapflow-model")?._meta).toEqual({
		ui: { resourceUri: CARD_URI },
		"ui/resourceUri": CARD_URI,
		"openai/outputTemplate": CARD_URI,
	});
	expect(tools.find((t) => t.name === "import-layer")?._meta).toEqual({
		ui: { resourceUri: CARD_URI },
		"ui/resourceUri": CARD_URI,
		"openai/outputTemplate": CARD_URI,
		"openai/fileParams": ["file"],
	});
	expect(page.text).toContain("W.tool === 'import-layer'");
	expect(page.text).toContain("w-qa");
	expect(page.text).toContain("w-color-by");
	expect(page.text).toContain("w-toggle-removed");
	expect(page.text).toContain("w-toggle-outlines");
	expect(page.text).toContain("w-tooltip");
	expect(tools.find((t) => t.name === "list-mosaics")?._meta).toEqual({
		ui: { resourceUri: CARD_URI },
		"ui/resourceUri": CARD_URI,
		"openai/outputTemplate": CARD_URI,
	});
	const listed = await c.callTool({ name: "list-mosaics", arguments: {} });
	expect(listed._meta).toEqual({
		"mapflow-interactive/widget": { tool: "list-mosaics" },
	});
	const cardOnly = tools.filter((t) =>
		(
			t._meta as { ui?: { visibility?: string[] } } | undefined
		)?.ui?.visibility?.includes("app"),
	);
	expect(cardOnly.map((t) => t.name).sort()).toEqual([
		"card-delete",
		"card-undo",
		"card-wand-accept",
		"card-wand-preview",
		"check-area",
		"list-images",
		"upload-refresh",
	]);
	for (const tool of cardOnly) {
		expect(
			(tool._meta as { "openai/widgetAccessible"?: boolean })?.[
				"openai/widgetAccessible"
			],
		).toBe(true);
	}
});

test("app-only card micro-edit RPCs route to /api/agent/v2/sessions/{sid}/card/*", async () => {
	const c = await connect();
	await c.callTool({
		name: "card-delete",
		arguments: { sid: "s4", ids: ["r1.2", "r1.5"], note: "fp" },
	});
	await c.callTool({
		name: "card-undo",
		arguments: { sid: "s4", n: 1 },
	});
	await c.callTool({
		name: "card-wand-preview",
		arguments: { sid: "s4", x: 120, y: 240 },
	});
	await c.callTool({
		name: "card-wand-accept",
		arguments: { sid: "s4", previewId: "cw1" },
	});
	const calls = seen.filter((s) => s.url.origin === APP);
	expect(calls.map((s) => `${s.method} ${s.url.pathname}`)).toEqual([
		"POST /api/agent/v2/sessions/s4/card/delete",
		"POST /api/agent/v2/sessions/s4/card/undo",
		"POST /api/agent/v2/sessions/s4/card/wand-preview",
		"POST /api/agent/v2/sessions/s4/card/wand-accept",
	]);
	expect(calls[0]?.body).toEqual({ ids: ["r1.2", "r1.5"], note: "fp" });
	expect(calls[1]?.body).toEqual({ n: 1 });
	expect(calls[2]?.body).toEqual({ x: 120, y: 240 });
	expect(calls[3]?.body).toEqual({ previewId: "cw1" });
});

test("without the app: the platform's tools alone, no instructions, no card", async () => {
	const c = await connect(null);
	const tools = (await c.listTools()).tools;
	expect(tools.some((t) => t.name === "start-session")).toBe(false);
	expect(tools.find((t) => t.name === "list-mosaics")?._meta).toBeUndefined();
	expect(c.getInstructions()).toBeUndefined();
});

test("without a Fewshot model its tool and arguments are left out", async () => {
	const off = await connect(config({ MAPFLOW_INTERACTIVE_FEWSHOT: "0" }));
	const tools = (await off.listTools()).tools;
	expect(
		tools
			.filter((t) => ["mapflow-models", "run-mapflow-model"].includes(t.name))
			.map((t) => t.name)
			.sort(),
	).toEqual(["mapflow-models", "run-mapflow-model"]);
	expect(tools.some((t) => t.name === "audit-points")).toBe(false);
	const run = tools.find((t) => t.name === "run")?.inputSchema
		.properties as Record<string, unknown>;
	expect(Object.keys(run)).not.toContain("refine");
	const on = await connect(config());
	const onTools = (await on.listTools()).tools;
	expect(onTools.some((t) => t.name === "audit-points")).toBe(true);
	expect(
		onTools
			.filter((t) => ["mapflow-models", "run-mapflow-model"].includes(t.name))
			.map((t) => t.name)
			.sort(),
	).toEqual(["mapflow-models", "run-mapflow-model"]);
});

test("G3 diff view, rawBeside, changed sheet, and local reshape op forward cleanly", async () => {
	const c = await connect();
	await c.callTool({
		name: "view",
		arguments: { sid: "s4", run: "r2", diff: "r1", rawBeside: true },
	});
	expect(seen.at(-1)?.url.pathname).toBe("/api/agent/v2/sessions/s4/view");
	expect(seen.at(-1)?.body).toMatchObject({
		run: "r2",
		diff: "r1",
		rawBeside: true,
	});

	await c.callTool({
		name: "sheet",
		arguments: { sid: "s4", run: "r2", pick: "changed", other: "r1" },
	});
	expect(seen.at(-1)?.url.pathname).toBe("/api/agent/v2/sessions/s4/sheet");
	expect(seen.at(-1)?.body).toMatchObject({
		run: "r2",
		pick: "changed",
		other: "r1",
	});

	await c.callTool({
		name: "review-queue",
		arguments: { sid: "s4", by: "large", rawBeside: true },
	});
	expect(seen.at(-1)?.url.pathname).toBe(
		"/api/agent/v2/sessions/s4/review-queue",
	);
	expect(seen.at(-1)?.body).toMatchObject({ by: "large", rawBeside: true });

	await c.callTool({
		name: "edit",
		arguments: {
			sid: "s4",
			reshape: [
				{
					id: "r1.1",
					op: "add",
					box: [10, 10, 40, 40],
					include: [[25, 25]],
				},
				{
					id: "r1.2",
					op: "erase",
					box: [50, 50, 80, 80],
					exclude: [[65, 65]],
				},
			],
		},
	});
	expect(seen.at(-1)?.url.pathname).toBe("/api/agent/v2/sessions/s4/edit");
	expect(seen.at(-1)?.body).toMatchObject({
		reshape: [
			{ id: "r1.1", op: "add", box: [10, 10, 40, 40], include: [[25, 25]] },
			{ id: "r1.2", op: "erase", box: [50, 50, 80, 80], exclude: [[65, 65]] },
		],
	});
});

test("derive-recipe forwards options and words its next step", async () => {
	answer = (u) =>
		u.pathname === "/api/agent/v2/sessions/s4/derive-recipe"
			? envelope({
					run: "r4",
					source_run: "r2",
					model: "sam3",
					publishable: true,
					agreement: { f1: 0.91 },
					next: {
						step: "derive-recipe",
						run: "r4",
						sourceRun: "r2",
						f1: 0.91,
						publishable: true,
					},
				})
			: undefined;
	const c = await connect();
	const res = await c.callTool({
		name: "derive-recipe",
		arguments: { sid: "s4", run: "r2", model: "sam3", maxPositives: 6 },
	});
	const call = seen.find((s) => s.url.origin === APP) as Seen;
	expect(call.method).toBe("POST");
	expect(call.url.pathname).toBe("/api/agent/v2/sessions/s4/derive-recipe");
	expect(call.body).toMatchObject({
		run: "r2",
		model: "sam3",
		maxPositives: 6,
		maxNegatives: 8,
		inferFilter: true,
		replayTransforms: true,
	});
	const parsed = JSON.parse(text(res));
	expect(parsed.publishable).toBe(true);
	expect(parsed.next).toContain('finish(sid, run="r4", save="<name>")');
});

test("card page includes scoped feedback toggle, shift-drag multi-select, and region box markup", async () => {
	const c = await connect();
	const res = await c.readResource({ uri: CARD_URI });
	const html = (res.contents[0] as { text?: string }).text ?? "";
	expect(html).toContain("Fix only here");
	expect(html).toContain("Pattern across image");
	expect(html).toContain("w-draft-scope");
	expect(html).toContain("w-region-btn");
	expect(html).toContain("Region box");
	expect(html).toContain("box_px");
	expect(html).toContain("boxZoom: false");
});

test("import-layer opens drop-zone card with no source and forwards ChatGPT file attachment", async () => {
	answer = (u, init) => {
		if (u.pathname !== "/api/agent/v2/sessions/s4/layers") return undefined;
		const body = init?.body ? JSON.parse(String(init.body)) : {};
		if (body.file) {
			return envelope({
				run: "r1",
				status: "ready",
				count: 2,
				next: { step: "polish-layer" },
			});
		}
		return envelope(
			{
				upload: "tok123",
				state: "waiting",
				sid: "s4",
				upload_url: `${APP}/agent/S123/layers/upload/tok123`,
				limits: {
					max_file_bytes: 67108864,
					max_features: 50000,
					formats: ["geojson", "gpkg", "zip"],
				},
				next: { step: "import-layer-send" },
			},
			{
				card: {
					tool: "import-layer",
					sid: "S123",
					handle: "s4",
					upload: "tok123",
					upload_url: `${APP}/agent/S123/layers/upload/tok123`,
					state: "waiting",
					max_bytes: 67108864,
					key: "k",
				},
			},
		);
	};
	const c = await connect();
	const drop = await c.callTool({
		name: "import-layer",
		arguments: { sid: "s4" },
	});
	expect(drop.isError).toBeFalsy();
	expect(JSON.parse(text(drop)).next).toContain(".geojson");
	expect(drop._meta).toEqual({
		"mapflow-interactive/widget": {
			tool: "import-layer",
			sid: "S123",
			handle: "s4",
			upload: "tok123",
			upload_url: `${APP}/agent/S123/layers/upload/tok123`,
			state: "waiting",
			max_bytes: 67108864,
			key: "k",
		},
	});
	const attached = await c.callTool({
		name: "import-layer",
		arguments: {
			sid: "s4",
			file: {
				download_url: "https://files.oaiusercontent.com/abc/crowns.geojson",
				file_id: "file-abc",
				file_name: "crowns.geojson",
			},
		},
	});
	expect(attached.isError).toBeFalsy();
	expect(JSON.parse(text(attached)).run).toBe("r1");
	const lastCall = seen.filter((s) => s.url.origin === APP).at(-1) as Seen;
	expect(lastCall.body).toEqual({
		file: {
			download_url: "https://files.oaiusercontent.com/abc/crowns.geojson",
			file_id: "file-abc",
			file_name: "crowns.geojson",
		},
		note: "",
	});
});
