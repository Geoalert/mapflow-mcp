import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	setSystemTime,
	test,
} from "bun:test";
import { createMapflowClient } from "../mapflow-client.js";

const mockUserStatus = {
	email: "test@example.com",
	processedArea: 100,
	remainingArea: 900,
	areaLimit: 1000,
	memoryLimit: 500,
	models: [],
	teams: [],
};

describe("request authentication", () => {
	let originalFetch: typeof fetch;
	let mockFetch: ReturnType<typeof mock>;
	const originalEnv = { ...process.env };

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		mockFetch = mock(() =>
			Promise.resolve(
				new Response(JSON.stringify(mockUserStatus), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			),
		);
		globalThis.fetch = mockFetch as unknown as typeof fetch;
		process.env.MAPFLOW_TOKEN = "my-secret-token";
		process.env.MAPFLOW_BASE_URL = "https://api.mapflow.ai";
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		for (const key of ["MAPFLOW_TOKEN", "MAPFLOW_BASE_URL"]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
	});

	test("includes Basic authorization header", async () => {
		const client = createMapflowClient("test-token");
		await client.request("/rest/user/status");

		expect(mockFetch).toHaveBeenCalledTimes(1);
		const [url, init] = mockFetch.mock.calls[0] as [URL, RequestInit];
		expect(url.toString()).toBe("https://api.mapflow.ai/rest/user/status");

		const headers = init.headers as Record<string, string>;
		expect(headers.Accept).toBe("application/json");
		expect(headers.Authorization).toMatch(/^Basic .+$/);
	});

	test("handles 401 unauthorized response", async () => {
		mockFetch.mockImplementationOnce(() =>
			Promise.resolve(new Response("Unauthorized", { status: 401 })),
		);

		const client = createMapflowClient("test-token");

		await expect(client.request("/test")).rejects.toThrow(
			"Mapflow API request failed: 401",
		);
	});

	test("handles 403 forbidden response", async () => {
		mockFetch.mockImplementationOnce(() =>
			Promise.resolve(new Response("Forbidden", { status: 403 })),
		);

		const client = createMapflowClient("test-token");

		await expect(client.request("/test")).rejects.toThrow(
			"Mapflow API request failed: 403",
		);
	});
});

describe("getCachedUserStatus", () => {
	let originalFetch: typeof fetch;
	let mockFetch: ReturnType<typeof mock>;
	const originalEnv = { ...process.env };

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		mockFetch = mock(() =>
			Promise.resolve(
				new Response(JSON.stringify(mockUserStatus), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			),
		);
		globalThis.fetch = mockFetch as unknown as typeof fetch;
		process.env.MAPFLOW_TOKEN = "test-token";
		setSystemTime(new Date("2025-01-01T12:00:00.000Z"));
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		for (const key of ["MAPFLOW_TOKEN", "MAPFLOW_BASE_URL"]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
		setSystemTime();
	});

	test("fetches from API on first call", async () => {
		const client = createMapflowClient("test-token");
		const result = await client.getCachedUserStatus();

		expect(result.email).toBe("test@example.com");
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	test("returns cached data within TTL (5 minutes)", async () => {
		const client = createMapflowClient("test-token");

		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(1);

		// Advance time by 4 minutes (within TTL)
		setSystemTime(new Date("2025-01-01T12:04:00.000Z"));

		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(1); // Still 1, used cache
	});

	test("refreshes cache after TTL expires", async () => {
		const client = createMapflowClient("test-token");

		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(1);

		// Advance time by 5 minutes + 1ms (past TTL)
		setSystemTime(new Date("2025-01-01T12:05:00.001Z"));

		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(2); // Fetched again
	});

	test("cache valid at 4:59.999, expired at 5:00.000", async () => {
		const client = createMapflowClient("test-token");

		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(1);

		// At 4 minutes 59.999 seconds - cache is still valid
		setSystemTime(new Date("2025-01-01T12:04:59.999Z"));
		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(1); // Cache still valid

		// At exactly 5 minutes - cache is expired (uses > not >=)
		setSystemTime(new Date("2025-01-01T12:05:00.000Z"));
		await client.getCachedUserStatus();
		expect(mockFetch).toHaveBeenCalledTimes(2); // Cache expired
	});
});

const mockProcessing = {
	id: "550e8400-e29b-41d4-a716-446655440000",
	name: "Test Processing",
	projectId: "770e8400-e29b-41d4-a716-446655440099",
	status: "IN_PROGRESS",
	percentCompleted: 50,
	cost: 10.5,
	vectorLayer: {
		id: "660e8400-e29b-41d4-a716-446655440001",
		name: "Buildings",
		tileJsonUrl: "https://example.com/tiles.json",
	},
	rasterLayer: null,
	resultRasterLayer: null,
	messages: [],
};

const mockGeometry: { type: "Polygon"; coordinates: [number, number][][] } = {
	type: "Polygon",
	coordinates: [
		[
			[0, 0],
			[1, 0],
			[1, 1],
			[0, 1],
			[0, 0],
		],
	],
};

describe("createProcessing", () => {
	let originalFetch: typeof fetch;
	let mockFetch: ReturnType<typeof mock>;
	const originalEnv = { ...process.env };

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		mockFetch = mock((url: URL) =>
			Promise.resolve(
				new Response(
					JSON.stringify(
						url.pathname === "/rest/user/status"
							? {
									models: [
										{
											id: "550e8400-e29b-41d4-a716-446655440000",
											name: "🏠 Buildings",
										},
									],
									dataProviders: [{ name: "Mapbox" }],
								}
							: url.pathname === "/rest/models/lab"
								? []
								: mockProcessing,
					),
					{
						status: 200,
						headers: { "Content-Type": "application/json" },
					},
				),
			),
		);
		globalThis.fetch = mockFetch as unknown as typeof fetch;
		process.env.MAPFLOW_TOKEN = "test-token";
		process.env.MAPFLOW_BASE_URL = "https://api.mapflow.ai";
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		for (const key of ["MAPFLOW_TOKEN", "MAPFLOW_BASE_URL"]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
	});

	test("sends POST request to /rest/processings/v2", async () => {
		const client = createMapflowClient("test-token");
		await client.createProcessing({
			name: "Test",
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
			source: { type: "provider", name: "Mapbox", zoom: 18 },
		});

		expect(mockFetch).toHaveBeenCalledTimes(3);
		const [url, init] = mockFetch.mock.calls[2] as [URL, RequestInit];
		expect(url.toString()).toBe("https://api.mapflow.ai/rest/processings/v2");
		expect(init.method).toBe("POST");
	});

	test("transforms flat input to v2 nested params", async () => {
		const client = createMapflowClient("test-token");
		await client.createProcessing({
			name: "Test",
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
			source: { type: "provider", name: "Mapbox", zoom: 18 },
			inferenceParams: { threshold: "0.5" },
		});

		const [, init] = mockFetch.mock.calls[2] as [URL, RequestInit];
		const body = JSON.parse(init.body as string);

		expect(body.params.sourceParams.dataProvider).toEqual({
			providerName: "Mapbox",
			zoom: 18,
		});
		expect(body.params.inferenceParams).toEqual({ threshold: "0.5" });
	});

	test("includes projectId in request body when provided", async () => {
		const client = createMapflowClient("test-token");
		const projectId = "770e8400-e29b-41d4-a716-446655440099";
		await client.createProcessing({
			name: "Test",
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
			source: { type: "provider", name: "Mapbox", zoom: 18 },
			projectId,
		});

		const [, init] = mockFetch.mock.calls[2] as [URL, RequestInit];
		const body = JSON.parse(init.body as string);
		expect(body.projectId).toBe(projectId);
	});

	test("returns parsed processing response", async () => {
		const client = createMapflowClient("test-token");
		const result = await client.createProcessing({
			name: "Test",
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
			source: { type: "provider", name: "Mapbox", zoom: 18 },
		});

		expect(result.id).toBe(mockProcessing.id);
		expect(result.status).toBe("IN_PROGRESS");
	});
});

describe("getProcessing", () => {
	let originalFetch: typeof fetch;
	let mockFetch: ReturnType<typeof mock>;
	const originalEnv = { ...process.env };

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		mockFetch = mock(() =>
			Promise.resolve(
				new Response(JSON.stringify(mockProcessing), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			),
		);
		globalThis.fetch = mockFetch as unknown as typeof fetch;
		process.env.MAPFLOW_TOKEN = "test-token";
		process.env.MAPFLOW_BASE_URL = "https://api.mapflow.ai";
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		for (const key of ["MAPFLOW_TOKEN", "MAPFLOW_BASE_URL"]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
	});

	test("sends GET request to /rest/processings/{id}/v2", async () => {
		const client = createMapflowClient("test-token");
		const processingId = "550e8400-e29b-41d4-a716-446655440000";
		await client.getProcessing(processingId);

		expect(mockFetch).toHaveBeenCalledTimes(1);
		const [url] = mockFetch.mock.calls[0] as [URL, RequestInit];
		expect(url.toString()).toBe(
			`https://api.mapflow.ai/rest/processings/${processingId}/v2`,
		);
	});

	test("returns parsed processing with status and progress", async () => {
		const client = createMapflowClient("test-token");
		const result = await client.getProcessing(mockProcessing.id);

		expect(result.id).toBe(mockProcessing.id);
		expect(result.projectId).toBe(mockProcessing.projectId);
		expect(result.status).toBe("IN_PROGRESS");
		expect(result.percentCompleted).toBe(50);
	});
});

describe("calculateCost", () => {
	let originalFetch: typeof fetch;
	let mockFetch: ReturnType<typeof mock>;
	const originalEnv = { ...process.env };

	const mockUserStatusWithModels = {
		...mockUserStatus,
		models: [
			{
				id: "550e8400-e29b-41d4-a716-446655440000",
				name: "🏠 Buildings",
				blocks: [],
			},
		],
	};

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		mockFetch = mock((url: URL) => {
			if (url.pathname === "/rest/models/lab")
				return Promise.resolve(Response.json([]));
			const urlStr = url.toString();
			if (urlStr.includes("/rest/user/status")) {
				return Promise.resolve(
					new Response(JSON.stringify(mockUserStatusWithModels), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					}),
				);
			}
			return Promise.resolve(
				new Response(JSON.stringify({ dataCost: 5, processingCost: 10.5 }), {
					status: 200,
					headers: { "Content-Type": "text/plain" },
				}),
			);
		});
		globalThis.fetch = mockFetch as unknown as typeof fetch;
		process.env.MAPFLOW_TOKEN = "test-token";
		process.env.MAPFLOW_BASE_URL = "https://api.mapflow.ai";
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		for (const key of ["MAPFLOW_TOKEN", "MAPFLOW_BASE_URL"]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
	});

	test("sends POST request to /rest/processing/cost/details/v2", async () => {
		const client = createMapflowClient("test-token");
		await client.calculateCost({
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
		});

		// Account status and Lab catalog are loaded before the cost calculation
		expect(mockFetch).toHaveBeenCalledTimes(3);
		const [url, init] = mockFetch.mock.calls[2] as [URL, RequestInit];
		expect(url.toString()).toBe(
			"https://api.mapflow.ai/rest/processing/cost/details/v2",
		);
		expect(init.method).toBe("POST");
	});

	test("accepts areaSqKm instead of geometry", async () => {
		const client = createMapflowClient("test-token");
		await client.calculateCost({
			wdName: "🏠 Buildings",
			areaSqKm: 10,
		});

		// Third call is the cost calculation after both catalogs
		const [, init] = mockFetch.mock.calls[2] as [URL, RequestInit];
		const body = JSON.parse(init.body as string);

		expect(body.areaSqKm).toBe(10);
		expect(body.geometry).toBeUndefined();
	});

	test("returns total and cost breakdown", async () => {
		const client = createMapflowClient("test-token");
		const cost = await client.calculateCost({
			wdName: "🏠 Buildings",
			geometry: mockGeometry,
		});

		expect(cost).toEqual({
			cost: 15.5,
			dataCost: 5,
			processingCost: 10.5,
			unit: "credits",
			preliminary: true,
		});
	});
});
