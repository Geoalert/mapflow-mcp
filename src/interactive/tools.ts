// Mapflow Interactive MCP tools: clean-slate, directory-compliant, strict typed schemas,
// concise deduplicated descriptions, return-shape hints, and accurate ToolAnnotations.

import * as z from "zod";

export type Route = { method: "GET" | "POST" | "PUT"; path: string };
export type InteractiveTool = {
	name: string;
	title: string;
	description: string;
	annotations: {
		readOnlyHint: boolean;
		destructiveHint: boolean;
		idempotentHint: boolean;
		openWorldHint: boolean;
	};
	_meta?: Record<string, unknown>;
	route: Route;
	/** Listed only with a Fewshot model (MAPFLOW_INTERACTIVE_FEWSHOT). */
	fewshot?: boolean;
	/** App-only UI widget RPCs, hidden from agents by default. */
	appOnly?: boolean;
	inputSchema: z.ZodRawShape;
};

/** Backend `/api/agent/v2` routes by operationId. */
export const ROUTES = {
	"add-image": { method: "POST", path: "/api/agent/v2/images" },
	"quote-image": { method: "POST", path: "/api/agent/v2/quote-image" },
	audit: { method: "POST", path: "/api/agent/v2/sessions/{sid}/audit" },
	"audit-points": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/audit-points",
	},
	"get-pending-edits": {
		method: "GET",
		path: "/api/agent/v2/sessions/{sid}/changes",
	},
	"apply-pending-edits": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/changes",
	},
	combine: { method: "POST", path: "/api/agent/v2/sessions/{sid}/combine" },
	"compare-runs": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/compare",
	},
	"derive-recipe": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/derive-recipe",
	},
	edit: { method: "POST", path: "/api/agent/v2/sessions/{sid}/edit" },
	export: { method: "GET", path: "/api/agent/v2/sessions/{sid}/export" },
	finish: { method: "POST", path: "/api/agent/v2/sessions/{sid}/finish" },
	"get-session": { method: "GET", path: "/api/agent/v2/sessions/{sid}" },
	"image-status": { method: "GET", path: "/api/agent/v2/images/{image}" },
	"import-layer": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/layers",
	},
	"layer-status": {
		method: "GET",
		path: "/api/agent/v2/sessions/{sid}/save-layer/{workflow}",
	},
	"list-sessions": { method: "GET", path: "/api/agent/v2/sessions" },
	"mapflow-models": { method: "GET", path: "/api/agent/v2/mapflow-models" },
	publish: { method: "POST", path: "/api/agent/v2/configs/{config}/publish" },
	"review-queue": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/review-queue",
	},
	run: { method: "POST", path: "/api/agent/v2/sessions/{sid}/runs" },
	"run-mapflow-model": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/mapflow-runs",
	},
	"save-layer": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/save-layer",
	},
	select: { method: "POST", path: "/api/agent/v2/sessions/{sid}/select" },
	"select-area": { method: "GET", path: "/api/agent/v2/mosaics/{mosaic}/area" },
	"set-intent": { method: "PUT", path: "/api/agent/v2/sessions/{sid}/intent" },
	sheet: { method: "POST", path: "/api/agent/v2/sessions/{sid}/sheet" },
	"start-session": { method: "POST", path: "/api/agent/v2/sessions" },
	stats: { method: "GET", path: "/api/agent/v2/sessions/{sid}/stats" },
	transform: { method: "POST", path: "/api/agent/v2/sessions/{sid}/transform" },
	"upload-status": { method: "GET", path: "/api/agent/v2/uploads/{upload}" },
	view: { method: "POST", path: "/api/agent/v2/sessions/{sid}/view" },
	"view-mosaic": {
		method: "POST",
		path: "/api/agent/v2/mosaics/{mosaic}/view",
	},
	wait: { method: "GET", path: "/api/agent/v2/sessions/{sid}/runs/{run}" },
	wand: { method: "POST", path: "/api/agent/v2/sessions/{sid}/wand" },
	// App-only widget RPCs (hidden from agents by default)
	"list-images": { method: "GET", path: "/api/agent/v2/mosaics" },
	"check-area": {
		method: "POST",
		path: "/api/agent/v2/mosaics/{mosaic}/area/check",
	},
	"upload-refresh": {
		method: "POST",
		path: "/api/agent/v2/uploads/{upload}/refresh",
	},
	"card-delete": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/card/delete",
	},
	"card-undo": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/card/undo",
	},
	"card-wand-preview": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/card/wand-preview",
	},
	"card-wand-accept": {
		method: "POST",
		path: "/api/agent/v2/sessions/{sid}/card/wand-accept",
	},
} as const satisfies Record<string, Route>;

// Compact reusable typed schemas (eliminates 22 z.any() params & 6.5 KB duplicated descriptions)
const sidField = () => z.string().max(40).describe("Session handle (e.g. s4).");
const runField = () =>
	z
		.string()
		.max(16)
		.optional()
		.describe("Run id (e.g. r2); default: pending edits or latest run.");
const previewField = () =>
	z
		.string()
		.max(12)
		.optional()
		.describe(
			'Coordinate frame: preview id (e.g. "p4"), "image" for native pixels, or omit for latest.',
		);
// Use z.array(...).min(N).max(N) instead of z.tuple(...) so JSON Schema always emits `items`
// (Zod v4 z.tuple emits 2020-12 `prefixItems` without `items`, which OpenAI/Codex CLI silently drops!).
const xyPoint = z.array(z.number()).min(2).max(2);
const pointArg = z.union([
	xyPoint,
	z.string().max(16),
	z.strictObject({
		x: z.number(),
		y: z.number(),
		preview: z.string().max(12).optional(),
	}),
]);
const boxArg = z.union([
	z.array(z.number()).min(4).max(4),
	z.array(xyPoint).min(2).max(2),
	z.string().max(32),
	z.strictObject({
		x0: z.number(),
		y0: z.number(),
		x1: z.number(),
		y1: z.number(),
		preview: z.string().max(12).optional(),
	}),
]);
const polygonArg = z.union([
	z.array(xyPoint).min(3),
	z.strictObject({
		points: z.array(xyPoint).min(3),
		preview: z.string().max(12).optional(),
	}),
]);
const bbox4 = z.array(z.number()).min(4).max(4);
const aoiInput = z.union([
	bbox4,
	z.string().max(32),
	z.looseObject({ type: z.string() }),
]);
const detRef = z.union([z.string().max(32), z.number().int().positive()]);
const exampleArg = z.union([
	z.string().max(32),
	xyPoint,
	z.strictObject({
		source: z.string().max(32).optional(),
		point: pointArg.optional(),
		polygon: polygonArg.optional(),
		sign: z
			.union([z.literal("+"), z.literal("-"), z.literal(1), z.literal(-1)])
			.optional(),
		preview: z.string().max(12).optional(),
	}),
]);

const CARD_META = {
	ui: { resourceUri: "ui://mapflow-interactive/card.html" },
	"ui/resourceUri": "ui://mapflow-interactive/card.html",
	"openai/outputTemplate": "ui://mapflow-interactive/card.html",
};

const READ = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};
const READ_CURSOR = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: false,
};
const WRITE_SAFE = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: false,
};
const WRITE_IDEM = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};
const WRITE_DESTR = {
	readOnlyHint: false,
	destructiveHint: true,
	idempotentHint: false,
	openWorldHint: false,
};

/** Agent-facing interactive tools (app-only widget RPCs stay registered with visibility:["app"] unless MAPFLOW_HIDE_APP_TOOLS=1 so claude.ai/ChatGPT chat cards remain functional). */
export function interactiveTools(
	fewshot: boolean,
	includeAppTools = process.env.MAPFLOW_HIDE_APP_TOOLS !== "1",
): InteractiveTool[] {
	const tools: InteractiveTool[] = [
		// --- Intake & Session Management ---
		{
			name: "list-sessions",
			title: "Interactive: List sessions",
			description:
				"List existing interactive sessions (newest first), available models, and saved configs. Use get-session(sid) for one session's runs. Returns {sessions, models, configs, next}.",
			annotations: READ,
			_meta: CARD_META,
			route: ROUTES["list-sessions"],
			inputSchema: {},
		},
		{
			name: "get-session",
			title: "Interactive: Get session state",
			description:
				"Get compact state of one session: image/GSD, scales with window_m & tiles, intent, runs ledger (id/model/count/area/checked/publishable), pending edits, selections, and specialists. Returns {sid, image, scales, intent, runs, pending_edits, selections, specialists}.",
			annotations: READ,
			route: ROUTES["get-session"],
			inputSchema: { sid: sidField() },
		},
		{
			name: "view-mosaic",
			title: "Interactive: View a mosaic",
			description:
				"Show a MyImagery mosaic with labelled grid cells (A1..Z9) and native_gsd_m vs preview_gsd_m (use native_gsd_m for model resolution checks!). With aoi, checks area/tiles. Returns {mosaic:{id,name,images,native_gsd_m}, view:{bounds,preview_gsd_m,cells}, session?, next} + image.",
			annotations: READ,
			route: ROUTES["view-mosaic"],
			inputSchema: {
				mosaic: z.string().max(64).describe("Mosaic UUID from list-mosaics."),
				region: bbox4.optional().describe("Zoom [w, s, e, n] degrees."),
				aoi: z
					.union([bbox4, z.string().max(32)])
					.optional()
					.describe(
						"Area to check: [w, s, e, n] degrees or cells (e.g. 'B2:D4').",
					),
			},
		},
		{
			name: "select-area",
			title: "Interactive: Pick area on chat card",
			description:
				"Open an interactive map card in chat UIs (claude.ai/ChatGPT) so the user can draw/confirm a <=5 km² AOI on a mosaic. Returns {mosaic, whole, area, max_tiles, next}.",
			annotations: READ,
			_meta: CARD_META,
			route: ROUTES["select-area"],
			inputSchema: {
				mosaic: z.string().max(64).describe("Mosaic UUID from list-mosaics."),
			},
		},
		{
			name: "quote-image",
			title: "Interactive: Quote session image cost",
			description:
				"Read-only quote (credit cost, area_km2, gsd_m, tiles/scales) before calling add-image. Accepts mosaic (aoi optional if <=5 km²), provider+aoi, processing, or cached geometryId. Returns {ok, problem?, area_km2?, gsd_m, tiles, scales, pays, price_credits, balance?}.",
			annotations: READ,
			route: ROUTES["quote-image"],
			inputSchema: {
				mosaic: z.string().max(64).optional().describe("Mosaic UUID."),
				provider: z
					.string()
					.max(120)
					.optional()
					.describe("Basemap provider name from list-imagery-sources."),
				zoom: z
					.int()
					.gte(13)
					.lte(22)
					.optional()
					.describe("Provider zoom (default 18)."),
				processing: z
					.string()
					.max(64)
					.optional()
					.describe("Processing UUID to polish."),
				aoi: aoiInput
					.optional()
					.describe(
						"[w,s,e,n] degrees, view-mosaic cells ('B2:D4'), or WGS84 GeoJSON. Optional for small mosaics (<=5 km²).",
					),
				geometryId: z
					.uuid()
					.optional()
					.describe(
						"Cached geometryId from get-mosaic, get-geoboundary, or buffer-aoi.",
					),
				region: bbox4
					.optional()
					.describe("view-mosaic region when aoi is cells."),
			},
		},
		{
			name: "add-image",
			title: "Interactive: Create session image",
			description:
				"Cut a MyImagery mosaic (aoi optional if <=5 km²), basemap provider, or existing processing into a session image handle (.vrt) for start-session. Call quote-image first if credit confirmation is needed; pass confirmPrice after user approves. Returns {image, aoi, width, height, gsd_m, tiles, scales, next}.",
			annotations: { ...WRITE_DESTR, openWorldHint: false },
			route: ROUTES["add-image"],
			inputSchema: {
				mosaic: z
					.string()
					.max(64)
					.optional()
					.describe("Mosaic UUID from list-mosaics."),
				provider: z
					.string()
					.max(120)
					.optional()
					.describe("Basemap provider from list-imagery-sources."),
				zoom: z
					.int()
					.gte(13)
					.lte(22)
					.optional()
					.describe("Provider zoom (default 18)."),
				processing: z
					.string()
					.max(64)
					.optional()
					.describe("Existing processing UUID (uses its imagery and area)."),
				aoi: aoiInput
					.optional()
					.describe(
						"[w,s,e,n] degrees, view-mosaic cells ('B2:D4'), or WGS84 GeoJSON. Optional for small mosaics (<=5 km²).",
					),
				geometryId: z
					.uuid()
					.optional()
					.describe(
						"Cached geometryId from get-mosaic, get-geoboundary, or buffer-aoi.",
					),
				region: bbox4
					.optional()
					.describe("view-mosaic region when aoi is cells."),
				title: z
					.string()
					.max(120)
					.optional()
					.describe("Short label for the session."),
				confirmPrice: z
					.int()
					.gte(1)
					.optional()
					.describe(
						"Confirmed price_credits from quote-image / confirm_required.",
					),
			},
		},
		{
			name: "image-status",
			title: "Interactive: Session image or upload status",
			description:
				"Check readiness and encoding progress of an add-image handle (.vrt) or upload-image token. Waits server-side up to waitSeconds (default 15s) to avoid polling loops. Returns {image, state, ready, width, height, gsd_m, encoded}.",
			annotations: READ,
			route: ROUTES["image-status"],
			inputSchema: {
				image: z
					.string()
					.max(200)
					.optional()
					.describe("Session image handle (.vrt) returned by add-image."),
				upload: z
					.string()
					.max(40)
					.optional()
					.describe("Upload token returned by upload-image."),
				model: z
					.string()
					.max(32)
					.optional()
					.describe("Model name for encoding progress."),
				preview: z
					.boolean()
					.default(false)
					.describe("Include overview picture."),
				waitSeconds: z
					.number()
					.gte(0)
					.lte(30)
					.default(15)
					.describe(
						"Wait up to N seconds (0..30, default 15) for ready state.",
					),
			},
		},
		{
			name: "start-session",
			title: "Interactive: Start a session",
			description:
				"Start an interactive session on a ready session image handle (.vrt from add-image or list-sessions, NOT a mosaic UUID). Returns {sid, live_url, image, scales:[{scale,gsd_m,window_m,tiles}], specialists:[{id,covers,res_m,cr_km2}], models, next}. Check specialists FIRST before choosing SAM3!",
			annotations: WRITE_SAFE,
			_meta: CARD_META,
			route: ROUTES["start-session"],
			inputSchema: {
				image: z
					.string()
					.max(200)
					.describe(
						"Session image handle (.vrt) from add-image or list-sessions (NOT a mosaic UUID).",
					),
				model: z
					.string()
					.max(32)
					.optional()
					.describe(
						'Initial model: "sam3" (default, countable objects) or "fewshot" (regions/textures). Specialists run via run-mapflow-model in any session.',
					),
				intent: z
					.string()
					.max(500)
					.optional()
					.describe("Initial task description."),
				copyQuery: z
					.strictObject({
						session: z.string().max(40).optional(),
						run: z.string().max(16).optional(),
						config: z.string().max(200).optional(),
					})
					.optional()
					.describe(
						'Copy a query from {config:"name"} or {session:"s4", run:"r3"}.',
					),
			},
		},
		{
			name: "set-intent",
			title: "Interactive: Set task intent & AOI",
			description:
				"Record the agreed target definition and optional AOI polygon/box for the session. Returns {intent, aoi_px?}.",
			annotations: WRITE_IDEM,
			route: ROUTES["set-intent"],
			inputSchema: {
				sid: sidField(),
				text: z
					.string()
					.max(1000)
					.describe("Agreed interpretation and stopping criteria."),
				aoiBox: boxArg
					.optional()
					.describe("AOI box [x0,y0,x1,y1] or grid cells ('B2:D4')."),
				aoiPolygon: polygonArg.optional().describe("AOI polygon [[x,y], ...]."),
				clearAoi: z.boolean().default(false),
				preview: previewField(),
			},
		},

		// --- Models & Runs ---
		{
			name: "mapflow-models",
			title: "Interactive: List Mapflow specialist models",
			description:
				"List entitled Mapflow specialist models (buildings, crowns, roads, forest, water, built-up, solars, swimming-pools, constructions, fields) with recommended_res_m, tunable params & ranges, switches, base_price_km2, and (when sid is given) live estimated_publish_price_km2. Always check before falling back to SAM3 on matching classes. Returns {models:[{id,name,recommended_res_m,params,switches,base_price_km2,estimated_publish_price_km2?}], next}.",
			annotations: READ,
			route: ROUTES["mapflow-models"],
			inputSchema: {
				sid: sidField().optional(),
			},
		},
		{
			name: "run-mapflow-model",
			title: "Interactive: Run a Mapflow specialist model",
			description:
				"Run an entitled Mapflow specialist model as a composable session run (buildings/roofs/garages, crowns/trees, roads, water, solars, pools, forest, fields, constructions, built-up). Waits up to timeout (max 45s; call wait if running). Returns {run, status, count, threshold, stats, delta?, estimated_publish_price_km2?, next}.",
			annotations: WRITE_SAFE,
			_meta: CARD_META,
			route: ROUTES["run-mapflow-model"],
			inputSchema: {
				sid: sidField(),
				model: z
					.string()
					.min(1)
					.max(200)
					.describe(
						'Specialist slug from mapflow-models (e.g. "crowns", "buildings", "roads", "water", "solars").',
					),
				dstRes: z
					.number()
					.gt(0)
					.optional()
					.describe(
						"Target resolution m/px (default: model's recommended_res_m). Mutually exclusive with scale.",
					),
				scale: z
					.number()
					.gt(0)
					.lte(4)
					.optional()
					.describe("Alternative to dstRes: multiplier on native resolution."),
				params: z
					.record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
					.optional()
					.describe(
						"Model params from mapflow-models — ALWAYS check each model's scale! buildings/roads/water use 0-255 ints; crowns uses foreground_threshold (0-1), expected_radius_px, h_maxima_threshold; solars/forest/built-up/constructions use threshold=0 (binary masks); swimming-pools uses 0-1 float.",
					),
				switches: z
					.record(z.string(), z.boolean())
					.optional()
					.describe(
						"Optional postprocessing switches from mapflow-models (e.g. {simplify:true, linearize:true}).",
					),
				timeout: z
					.preprocess(
						(v) =>
							typeof v === "number" && Number.isFinite(v) && v > 45 ? 45 : v,
						z.number().gte(0).lte(45),
					)
					.default(40)
					.describe(
						"Wait up to N seconds (max 45; higher values clamp to 45).",
					),
				note: z
					.string()
					.max(500)
					.default("")
					.describe("Short note on what this run tests."),
			},
		},
		{
			name: "run",
			title: "Interactive: Run SAM3 or Fewshot",
			description:
				"Update query fields (only those passed) and run SAM3 (texts/examples) or Fewshot (model='fewshot', +/- examples). Check scales[].window_m so objects fit inside a window; avoid scale=4 unless objects <15 px and tiles<=64. Returns {run, status, count, curve, by_text?, side_px?, scale_hint?, delta?, next} + overview image.",
			annotations: WRITE_SAFE,
			_meta: CARD_META,
			route: ROUTES.run,
			inputSchema: {
				sid: sidField(),
				model: z
					.enum(fewshot ? ["sam3", "fewshot"] : ["sam3"])
					.optional()
					.describe(
						'Switch model: "sam3" (texts+outlines) or "fewshot" (+ and - examples, no texts).',
					),
				texts: z
					.array(z.string().max(80))
					.max(10)
					.optional()
					.describe(
						"SAM3 plain 1-2 word nouns (e.g. ['shipping container', 'container']).",
					),
				add: z
					.array(exampleArg)
					.max(50)
					.optional()
					.describe(
						'Examples to add: "w1", "r2.5", "-r2.5", or {point:[x,y], sign:"+"|"-"} (Fewshot), or {polygon:[[x,y],...], sign:"+"}.',
					),
				remove: z
					.array(z.string().max(16))
					.optional()
					.describe("Example ids to remove."),
				thr: z
					.number()
					.gte(0.05)
					.lte(0.99)
					.optional()
					.describe(
						"Score threshold (SAM3 default 0.5; Fewshot narrow band 0.48-0.55, move by 0.01-0.02!).",
					),
				scale: z
					.number()
					.gt(0)
					.lte(4)
					.optional()
					.describe(
						"Scale from start-session scales (0.25, 0.5, 1, 2; use 0.25/0.5 for large objects >40m, 1/2 for normal/small).",
					),
				maskThr: z
					.number()
					.gte(0.05)
					.lte(0.95)
					.optional()
					.describe("SAM3 mask edge threshold (default 0.5)."),
				restore: z
					.string()
					.max(16)
					.optional()
					.describe(
						"Revert query to a previous run id (e.g. 'r2') before applying changes.",
					),
				branch: z
					.string()
					.max(40)
					.optional()
					.describe("Optional branch label."),
				preview: previewField(),
				overview: z
					.boolean()
					.default(true)
					.describe("Return overview picture."),
				note: z
					.string()
					.max(300)
					.default("")
					.describe("Short note on what this run tests."),
				...(fewshot
					? {
							r: z
								.int()
								.gte(0)
								.lte(10)
								.optional()
								.describe(
									"Fewshot click brush radius in 7px cells (default 2; use 0-1 for small objects).",
								),
							minSize: z
								.int()
								.gte(1)
								.optional()
								.describe("Fewshot min region area in 7px cells."),
							refine: z
								.boolean()
								.optional()
								.describe("Fewshot: refine regions with SAM3 wand."),
						}
					: {}),
			},
		},
		{
			name: "wait",
			title: "Interactive: Wait for running run",
			description:
				"Wait up to timeout seconds (max 45s) for a running run to finish. Returns {run, status, tiles?:[done,total], count, curve?, delta?, next}.",
			annotations: READ,
			_meta: CARD_META,
			route: ROUTES.wait,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				timeout: z
					.preprocess(
						(v) =>
							typeof v === "number" && Number.isFinite(v) && v > 45 ? 45 : v,
						z.number().gte(0).lte(45),
					)
					.default(45)
					.describe("Seconds to wait (max 45; higher values clamp to 45)."),
			},
		},
		{
			name: "compare-runs",
			title: "Interactive: Compare session runs",
			description:
				"Compare 2..6 ready runs side-by-side: count, total/median area_m2, score p10/p50/p90, and pairwise matched/unique counts + Jaccard overlap, with combine recommendations. Use before picking a final run or combining models! Returns {runs, pairs, iou, hint}.",
			annotations: READ,
			route: ROUTES["compare-runs"],
			inputSchema: {
				sid: sidField(),
				runs: z
					.array(z.string().max(16))
					.min(2)
					.max(6)
					.optional()
					.describe("Run ids to compare (default: last 6 ready runs)."),
				iou: z.number().gte(0.1).lte(0.95).default(0.5),
			},
		},
		{
			name: "combine",
			title: "Interactive: Combine runs",
			description:
				"Combine 2..8 finished runs into a new publishable run (r<k+1>). Use fill (union missing objects), intersect (keep agreed), vote, subtract (cuts runs[1..] out of runs[0] — works on objects AND regions, e.g. buildings/crowns minus roads!), seed (outline Fewshot additions), or merge (multi-class object_type layer). Returns {run, count, mode, from, delta?, next}.",
			annotations: WRITE_SAFE,
			route: ROUTES.combine,
			inputSchema: {
				sid: sidField(),
				runs: z
					.array(z.string().max(16))
					.min(2)
					.max(8)
					.describe("Runs to combine; runs[0] leads."),
				mode: z
					.enum([
						"fill",
						"intersect",
						"vote",
						"replace",
						"subtract",
						"seed",
						"merge",
					])
					.describe(
						"fill (runs[0] + missed objects from others), intersect (objects in all), vote (in >=k runs), replace (runs[1] replaces runs[0] in region/polygon), subtract (cuts runs[1..] polygons out of runs[0] — works on objects AND regions, e.g. crowns minus roads), seed (outlines Fewshot additions), merge (publishable multi-class layer tagging object_type).",
					),
				labels: z
					.array(z.string().max(60))
					.min(2)
					.max(8)
					.optional()
					.describe("merge: class label per run in order."),
				classTag: z
					.string()
					.max(60)
					.optional()
					.describe('merge: class property name (default "object_type").'),
				subtract: z
					.union([
						z.enum(["none", "priority"]),
						z.record(z.string(), z.array(z.string())),
					])
					.optional()
					.describe(
						'merge: overlap cutting — "none" | "priority" | {targetRun: [cutterRuns]}.',
					),
				iou: z.number().gte(0.1).lte(0.95).default(0.5),
				k: z
					.int()
					.gte(2)
					.lte(8)
					.optional()
					.describe("vote: minimum runs agreeing."),
				region: boxArg.optional().describe("replace: box or grid cells."),
				polygon: polygonArg
					.optional()
					.describe("replace: polygon [[x,y], ...]."),
				preview: previewField(),
				note: z.string().max(200).default(""),
				...(fewshot
					? {
							cover: z
								.number()
								.gt(0)
								.lte(1)
								.optional()
								.describe(
									"fill: skip objects already covered by runs[0] above this share.",
								),
							minScore: z
								.number()
								.gte(0)
								.lte(1)
								.optional()
								.describe("seed: min wand score (default 0.75)."),
						}
					: {}),
			},
		},
		{
			name: "transform",
			title: "Interactive: Transform or filter a run",
			description:
				"Run a post-processing step on a run (or selection/ids), creating normal run r<k+1> (inherits parent audit checks!). Includes op='filter' (drop by minArea/maxArea/minScore/minCompactness/inAoi), geometry cleanup (simplify, smooth, rectangles, regularize_buildings, split_necks, buffer, opening, closing, fill_holes, remove_overlaps, snap_to_neighbors — aligns adjacent polygons & closes narrow gaps without merging, merge_slivers, dissolve — NEVER use dissolve/closing on countable individual objects because they merge touching shapes!), Overture masking (overture_mask), and height/class enrichment. Returns {run, count, op, changed?, gone?, vertices_before?, vertices_after?, overlaps_before?, overlaps_after?, delta?}.",
			annotations: WRITE_SAFE,
			route: ROUTES.transform,
			inputSchema: {
				sid: sidField(),
				op: z
					.enum([
						"filter",
						"buffer",
						"opening",
						"closing",
						"fill_holes",
						"simplify",
						"smooth",
						"rectangles",
						"convex_hull",
						"remove_overlaps",
						"snap_to_neighbors",
						"merge_slivers",
						"dissolve",
						"split_necks",
						"buildings_heights",
						"buildings_classify",
						"forest_heights",
						"regularize_buildings",
						"overture_mask",
					])
					.describe("Operation to apply."),
				run: runField(),
				selection: z
					.string()
					.max(12)
					.optional()
					.describe("Limit op to this selection (sel<k>)."),
				ids: z
					.array(z.string().max(32))
					.min(1)
					.max(200)
					.optional()
					.describe("Limit op to specific detection ids."),
				minArea: z
					.number()
					.gte(0)
					.optional()
					.describe("filter: minimum area in unit (px or m2)."),
				maxArea: z
					.number()
					.gte(0)
					.optional()
					.describe("filter/fill_holes/merge_slivers: max area in unit."),
				minScore: z
					.number()
					.gte(0)
					.lte(1)
					.optional()
					.describe("filter: minimum confidence score."),
				minCompactness: z
					.number()
					.gte(0)
					.lte(1)
					.optional()
					.describe(
						"filter: min 4πA/P² (1=disc, 0.79=square; removes slivers).",
					),
				maxCompactness: z
					.number()
					.gte(0)
					.lte(1)
					.optional()
					.describe("filter: max 4πA/P²."),
				inAoi: z
					.boolean()
					.default(false)
					.describe("filter: keep only objects centred in session AOI."),
				distance: z
					.number()
					.gte(-500)
					.lte(500)
					.optional()
					.describe(
						"buffer/opening/closing/dissolve/snap_to_neighbors distance in unit (snap_to_neighbors default: 2 px or 0.5 m).",
					),
				unit: z
					.enum(["px", "m", "m2"])
					.default("px")
					.describe("px, m (lengths), or m2 (areas)."),
				tolerance: z
					.number()
					.gt(0)
					.lte(100)
					.optional()
					.describe("simplify: tolerance in image px."),
				iterations: z
					.int()
					.gte(1)
					.lte(5)
					.default(2)
					.describe("smooth iterations."),
				minIou: z
					.number()
					.gte(0.3)
					.lte(1)
					.default(0.8)
					.describe("rectangles/regularize_buildings min IoU."),
				dstRes: z
					.number()
					.gt(0)
					.optional()
					.describe("Enrichment target resolution (m/px)."),
				overtureLayer: z
					.enum([
						"buildings",
						"roads",
						"water",
						"landuse",
						"building",
						"segment",
						"land_use",
					])
					.optional(),
				overtureMode: z.enum(["load", "subtract", "intersect"]).default("load"),
				note: z.string().max(200).default(""),
			},
		},

		// --- Inspection, Selection & Verification ---
		{
			name: "view",
			title: "Interactive: View image or region",
			description:
				"Render the whole image (with labelled grid cells A1..Z9) or a zoomed region with a run's outlines. Pass diff=<earlier_run> to see unchanged (faint green), added (cyan), and removed (dashed red) with {unchanged, added, removed} counts; pass rawBeside=true for side-by-side overlay vs clean raw imagery. Keep zooms minimal (<=4 per session) to preserve context. Returns {preview, cells?, objects, run, k, diff?} + image.",
			annotations: READ,
			route: ROUTES.view,
			inputSchema: {
				sid: sidField(),
				region: boxArg
					.optional()
					.describe(
						"Zoom [x0,y0,x1,y1] or grid cells ('B2:C3'); omit for full image.",
					),
				aoi: z.boolean().default(false).describe("Zoom to session AOI."),
				run: runField(),
				hide: z
					.array(
						z.enum(["outlines", "labels", "examples", "wand", "grid", "aoi"]),
					)
					.optional(),
				preview: previewField(),
				diff: z
					.string()
					.max(16)
					.optional()
					.describe(
						"Compare run against this earlier run: unchanged faint green, added bright cyan, removed dashed red, plus {unchanged, added, removed} counts.",
					),
				rawBeside: z
					.boolean()
					.default(false)
					.describe(
						"Render clean raw imagery beside the outlined view so boundaries can be verified without outline occlusion.",
					),
			},
		},
		{
			name: "sheet",
			title: "Interactive: Contact sheet of detections",
			description:
				"Show a contact sheet of crops from a run or selection: random (precision estimate), borderline (tune threshold around `at`), top/bottom (scores), largest/smallest (merged/junk), not_in (diff vs `other`), changed (only added/removed/reshaped vs `other`), or boundary (Fewshot edges). Returns {run, pick, shown, of, items} + image.",
			annotations: READ,
			route: ROUTES.sheet,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				pick: z
					.enum(
						fewshot
							? [
									"random",
									"borderline",
									"top",
									"bottom",
									"largest",
									"smallest",
									"not_in",
									"changed",
									"boundary",
								]
							: [
									"random",
									"borderline",
									"top",
									"bottom",
									"largest",
									"smallest",
									"not_in",
									"changed",
								],
					)
					.default("random"),
				n: z.int().gte(1).lte(48).default(24),
				at: z
					.number()
					.gte(0)
					.lte(1)
					.optional()
					.describe("borderline: threshold to inspect around."),
				other: z
					.string()
					.max(16)
					.optional()
					.describe("not_in/changed: run to compare against."),
				selection: z
					.string()
					.max(12)
					.optional()
					.describe("Show objects from selection sel<k>."),
				seed: z.int().optional(),
			},
		},
		{
			name: "stats",
			title: "Interactive: Run statistics",
			description:
				"Get count, AOI coverage, area_m2 quartiles, density/ha, and optional per-cell or per-area-bin breakdown. Returns {run, count, counted, coverage, area_m2, object_area_m2, density}.",
			annotations: READ,
			route: ROUTES.stats,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				by: z.array(z.enum(["cells", "area"])).optional(),
			},
		},
		{
			name: "select",
			title: "Interactive: Select a subset of objects",
			description:
				"Query objects meeting spatial/attribute predicates into a selection handle (sel<k>) without creating a new run, or pick diverse clean exemplars (pick=\"diverse\", n=5) to seed SAM3/Fewshot via run(add=[...]). Pass sel<k> to sheet(selection), edit(delete:['sel1']), or transform(selection). Returns {selection, count, ids, pick?, next}.",
			annotations: READ_CURSOR,
			route: ROUTES.select,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				region: boxArg.optional(),
				polygon: polygonArg.optional(),
				minArea: z.number().gte(0).optional(),
				maxArea: z.number().gte(0).optional(),
				unit: z.enum(["px", "m2"]).default("px"),
				minScore: z.number().gte(0).lte(1).optional(),
				maxScore: z.number().gte(0).lte(1).optional(),
				minCompactness: z.number().gte(0).lte(1).optional(),
				maxCompactness: z.number().gte(0).lte(1).optional(),
				label: z.string().max(60).optional(),
				made: z.enum(["hand", "model"]).optional(),
				other: z
					.string()
					.max(16)
					.optional()
					.describe("Other run for spatial relation `how`."),
				how: z
					.enum([
						"matched",
						"unmatched",
						"inside",
						"outside",
						"intersects",
						"near",
					])
					.optional(),
				distance: z
					.number()
					.gte(0)
					.optional()
					.describe("near: distance in image px."),
				iou: z.number().gte(0.05).lte(1).default(0.5),
				mode: z.enum(["new", "add", "remove", "intersect"]).default("new"),
				selection: z
					.string()
					.max(12)
					.optional()
					.describe("Existing sel<k> for add/remove/intersect."),
				ids: z.array(z.string().max(32)).optional(),
				pick: z
					.enum(["diverse"])
					.optional()
					.describe(
						'Set to "diverse" to sample n spatially & visually diverse, median-sized, compact exemplars for run(add=[...]).',
					),
				n: z
					.int()
					.gte(1)
					.lte(20)
					.default(5)
					.describe(
						'Number of exemplars to pick when pick="diverse" (default 5).',
					),
				preview: previewField(),
			},
		},
		{
			name: "audit",
			title: "Interactive: Audit recall in random cells",
			description:
				"Show 1..9 full-res random cells with a run's outlines to estimate recall (missed objects). Required alongside random sheet before finish. Returns {run, cells, objects} + image.",
			annotations: READ_CURSOR,
			route: ROUTES.audit,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				cells: z.int().gte(1).lte(9).default(6),
				seed: z.int().optional(),
			},
		},
		{
			name: "audit-points",
			title: "Interactive: Points audit (regions)",
			description:
				"Two-step region verification: first call generates random crosshair crops (no outlines shown); second call submits labels={'1':'in'|'out'|'unsure', ...} for ALL points to compute pixel precision/recall/IoU. Returns {audit, points} + image or {precision, recall, iou}.",
			annotations: READ_CURSOR,
			fewshot: true,
			route: ROUTES["audit-points"],
			inputSchema: {
				sid: sidField(),
				run: runField(),
				n: z.int().gte(2).lte(60).default(40),
				audit: z
					.string()
					.max(12)
					.optional()
					.describe("Audit id from first call when submitting labels."),
				labels: z
					.record(z.string(), z.enum(["in", "out", "unsure"]))
					.optional()
					.describe("Label EVERY point id ('1'..'N') as in, out, or unsure."),
				seed: z.int().optional(),
			},
		},

		// --- Polish & Manual Edits (Cleanly Split Read/Write) ---
		{
			name: "review-queue",
			title: "Interactive: Inspect next review batch",
			description:
				"Read-only defect-driven review queue: returns highest-yield anomaly suspects with reason tags (by='anomalies': merges, overlaps/splits, slivers, low-score tail; returns done+clean early if none), cells ranked by likely missed-object density (by='miss_hotspots', optional `other`), largest outlines (by='large'), reading-order cells (by='cells'), or disagreements vs `other`. Pass rawBeside=true to show clean raw imagery beside each overlay for boundary checks without outline occlusion. Apply fixes in batches with `edit(...)`, then call review-queue again. Keep to <=3 rounds unless user asks for exhaustive polish. Returns {run, preview, ids?, items?, by_tag?, clean?, reviewed, of, done?, next} + image.",
			annotations: READ_CURSOR,
			route: ROUTES["review-queue"],
			inputSchema: {
				sid: sidField(),
				run: runField(),
				by: z
					.enum([
						"anomalies",
						"miss_hotspots",
						"large",
						"cells",
						"disagreements",
					])
					.optional()
					.describe(
						"anomalies (composite defect triage: merges/overlaps/slivers/low-score, early-exits when clean), miss_hotspots (cells ranked by missed-object density, optional other), large (largest outlines), cells (reading order), or disagreements (vs other).",
					),
				other: z
					.string()
					.max(16)
					.optional()
					.describe(
						"disagreements or miss_hotspots: second run to compare against.",
					),
				cell: z.int().gte(32).lte(8192).optional(),
				restart: z.boolean().default(false),
				rawBeside: z
					.boolean()
					.default(false)
					.describe(
						"Render clean raw imagery side-by-side beside each overlay crop/cell to inspect boundaries without outline occlusion.",
					),
			},
		},
		{
			name: "wand",
			title: "Interactive: Magic wand outline",
			description:
				"Outline one object from include/exclude points or a box (must fit inside 1 window_m; use coarser scale if larger), or batch-outline `points` into w1, w2... for run(add=['w1','w2']). Returns {w, preview, area_px, candidates} + image.",
			annotations: WRITE_SAFE,
			route: ROUTES.wand,
			inputSchema: {
				sid: sidField(),
				points: z
					.array(pointArg)
					.max(20)
					.optional()
					.describe("Batch-outline several separate objects: [[x,y], ...]."),
				include: z
					.array(pointArg)
					.max(20)
					.optional()
					.describe("Positive click(s) on one object."),
				exclude: z
					.array(pointArg)
					.max(20)
					.optional()
					.describe("Negative click(s) off the object."),
				box: boxArg
					.optional()
					.describe("Bounding box around one object (must fit 1 window)."),
				w: z
					.union([z.string().max(16), z.int().positive()])
					.optional()
					.describe("Refine existing wand id (e.g. 'w3')."),
				candidate: z.int().gte(0).lte(3).optional(),
				preview: previewField(),
			},
		},
		{
			name: "edit",
			title: "Interactive: Stage manual object edits",
			description:
				"Stage one-off manual fixes on THIS session image (not part of published recipes): delete ids/selections, add objects by click points (or split merged outlines by passing 1 point per object inside it), copy borderline ids, merge/split/draw/reshape/label. Staged until apply-pending-edits(commit) or finish. Returns {run, count, applied, odd?}.",
			annotations: WRITE_DESTR,
			route: ROUTES.edit,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				delete: z
					.array(detRef)
					.max(500)
					.optional()
					.describe(
						"Ids or selection handles to delete (e.g. ['r2.12', 'sel1'] or [12, 15]).",
					),
				add: z
					.array(pointArg)
					.max(60)
					.optional()
					.describe(
						"Click points [[x,y], ...] on missed objects (or 1 point per sub-object inside a merged outline to cut it).",
					),
				copy: z
					.array(z.string().max(32))
					.max(200)
					.optional()
					.describe("Borderline or other-run ids to copy in (e.g. ['r2.b4'])."),
				merge: z
					.array(z.array(detRef).min(2))
					.max(100)
					.optional()
					.describe("Groups of ids to merge: [['r2.4', 'r2.5']]."),
				split: z
					.array(
						z.strictObject({
							id: detRef,
							parts: z.int().gte(2).lte(20),
						}),
					)
					.max(50)
					.optional()
					.describe("Split id into N parts when points aren't clear."),
				reshape: z
					.array(
						z.strictObject({
							id: detRef,
							op: z
								.enum(["replace", "add", "erase"])
								.default("replace")
								.optional()
								.describe(
									"replace (default whole-object re-outline), add (local box-clipped union), or erase (local box-clipped difference) — add/erase preserve 100% of the polygon outside box.",
								),
							include: z.array(pointArg).optional(),
							exclude: z.array(pointArg).optional(),
							box: boxArg.optional(),
							points: z.array(xyPoint).min(3).optional(),
							smooth: z.boolean().optional(),
						}),
					)
					.max(20)
					.optional(),
				draw: z
					.array(
						z.strictObject({
							points: z.array(xyPoint).min(3),
							smooth: z.boolean().optional(),
							label: z.string().max(60).optional(),
						}),
					)
					.max(50)
					.optional(),
				label: z
					.strictObject({
						ids: z.array(detRef).min(1),
						to: z.string().max(60),
					})
					.optional()
					.describe(
						"Relabel ids or selection handle: {ids:['sel1'], to:'shed'}.",
					),
				preview: previewField(),
				show: z.boolean().default(false),
				note: z.string().max(200).default(""),
			},
		},
		{
			name: "get-pending-edits",
			title: "Interactive: View staged edits",
			description:
				"Read-only summary of staged edits pending on this session before committing, undoing, or discarding. Returns {pending, base?, edits?, count?}.",
			annotations: READ,
			route: ROUTES["get-pending-edits"],
			inputSchema: { sid: sidField() },
		},
		{
			name: "apply-pending-edits",
			title: "Interactive: Commit, undo, or discard edits",
			description:
				"Commit staged edits as a new run, undo the last N edit batches, or discard all staged edits. Returns {pending, run?, count?}.",
			annotations: WRITE_DESTR,
			route: ROUTES["apply-pending-edits"],
			inputSchema: {
				sid: sidField(),
				action: z.enum(["commit", "undo", "discard"]),
				n: z
					.int()
					.gte(1)
					.lte(50)
					.default(1)
					.describe("undo: how many batches to undo."),
				note: z.string().max(300).default(""),
			},
		},
		{
			name: "derive-recipe",
			title: "Interactive: Synthesize publishable recipe from polished run",
			description:
				"Bridge a polished/imported run (which carries non-publishable edit/import stops) into a fresh publishable Path 2B model run (SAM3 or Fewshot) by extracting diverse positive exemplars (prioritizing added misses + kept detections), negative exemplars (deleted false positives + background points), and optional publishable area filter / post-edit transforms. Returns {run, source_run, model, scale, count, publishable, recipe_steps, exemplars, agreement:{f1,precision,recall,jaccard}, next}.",
			annotations: WRITE_SAFE,
			_meta: CARD_META,
			route: ROUTES["derive-recipe"],
			inputSchema: {
				sid: sidField(),
				run: runField(),
				model: z
					.enum(["auto", "sam3", "fewshot"])
					.default("auto")
					.describe(
						'Target publishable model: "auto" (prefers SAM3 for objects), "sam3", or "fewshot".',
					),
				texts: z
					.array(z.string().max(80))
					.max(10)
					.optional()
					.describe(
						"Optional SAM3 text prompts (defaults to session texts or dominant detection label).",
					),
				scale: z
					.union([
						z.literal(0.25),
						z.literal(0.5),
						z.literal(1),
						z.literal(2),
						z.literal(4),
					])
					.optional()
					.describe(
						"Optional scale override (0.25, 0.5, 1, 2, 4); auto-selected from median object size if omitted.",
					),
				thr: z
					.union([z.number(), z.literal("default")])
					.optional()
					.describe("Optional score threshold override."),
				maxPositives: z
					.int()
					.gte(1)
					.lte(20)
					.default(8)
					.describe("Max positive exemplars to extract (default 8)."),
				maxNegatives: z
					.int()
					.gte(0)
					.lte(20)
					.default(8)
					.describe(
						"Max negative exemplars (deleted FPs + background points for Fewshot; default 8).",
					),
				inferFilter: z
					.boolean()
					.default(true)
					.describe(
						"Attach a conservative publishable min/max area filter when it drops unmatched size outliers.",
					),
				replayTransforms: z
					.boolean()
					.default(true)
					.describe(
						"Replay publishable post-edit transforms (e.g. simplify/smooth/regularize) on top of the synthesized run.",
					),
				overview: z
					.boolean()
					.default(true)
					.describe("Return overview picture of the synthesized run."),
				note: z.string().max(300).default(""),
			},
		},

		// --- Finishing, Import/Export & Publishing ---
		{
			name: "import-layer",
			title: "Interactive: Import layer to polish",
			description:
				"Import a vector layer (.geojson, .gpkg, zipped .shp) into the session as a run to polish. Accepts an existing Mapflow processing (processing=<uuid>), ChatGPT file attachment (file), public url, or base64 content. Call import-layer(sid) with NO source (optional label/classes/note) to open an inline drag-and-drop upload card in chat (up to 64 MB). Returns {run, count, classes?, next} or {upload, upload_url, limits, next}.",
			annotations: WRITE_SAFE,
			_meta: { ...CARD_META, "openai/fileParams": ["file"] },
			route: ROUTES["import-layer"],
			inputSchema: {
				sid: sidField(),
				processing: z
					.string()
					.max(64)
					.optional()
					.describe("Mapflow processing UUID."),
				file: z
					.strictObject({
						download_url: z.url(),
						file_id: z.string(),
						file_name: z.string().optional(),
						mime_type: z.string().optional(),
					})
					.optional()
					.describe(
						"Vector layer attachment (.geojson/.gpkg/.zip) supplied by the chat host.",
					),
				classes: z
					.array(z.string().max(60))
					.max(20)
					.optional()
					.describe("Keep only named classes."),
				url: z.string().max(4096).optional(),
				content: z.string().optional().describe("Base64 file bytes."),
				name: z.string().max(255).optional(),
				label: z.string().max(60).optional(),
				note: z.string().max(300).default(""),
			},
		},
		{
			name: "finish",
			title: "Interactive: Finish session & save config",
			description:
				"Finalize the session on a verified run (random sheet + audit/reviewed cells, or audit-points for regions), commit pending edits, and optionally save the reusable pipeline config (save='name') for publish. Returns {run, count, links, saved?, next} + final overview image.",
			annotations: WRITE_DESTR,
			_meta: CARD_META,
			route: ROUTES.finish,
			inputSchema: {
				sid: sidField(),
				summary: z
					.string()
					.describe(
						"Final count/area, precision/recall estimates, and chosen model/params.",
					),
				run: runField(),
				unverified: z
					.boolean()
					.default(false)
					.describe(
						"Bypass verification check ONLY if user asked for an unchecked quick count.",
					),
				save: z
					.string()
					.max(200)
					.optional()
					.describe(
						"Save the pipeline recipe (up to this run) as a reusable config name.",
					),
			},
		},
		{
			name: "export",
			title: "Interactive: Export run download link",
			description:
				"Generate a download link for a run's polygons (geojson, gpkg, shp). Returns {run, format, url}.",
			annotations: READ,
			route: ROUTES.export,
			inputSchema: {
				sid: sidField(),
				run: runField(),
				format: z.enum(["geojson", "gpkg", "shp"]).default("geojson"),
			},
		},
		{
			name: "save-layer",
			title: "Interactive: Save run to Mapflow project",
			description:
				"Import a session run as a vector layer into the user's Mapflow project. Returns {workflow, status, next}; poll completion with layer-status(sid, workflow).",
			annotations: WRITE_SAFE,
			route: ROUTES["save-layer"],
			inputSchema: {
				sid: sidField(),
				run: runField(),
				name: z
					.string()
					.max(200)
					.optional()
					.describe("Layer name in the Mapflow project."),
			},
		},
		{
			name: "layer-status",
			title: "Interactive: Check save-layer import status",
			description:
				"Read-only status check for a save-layer import workflow until OK or FAILED. Returns {workflow, status, layer_id?}.",
			annotations: READ,
			route: ROUTES["layer-status"],
			inputSchema: {
				sid: sidField(),
				workflow: z
					.int()
					.gte(1)
					.describe("Workflow id returned by save-layer."),
			},
		},
		{
			name: "publish",
			title: "Interactive: Publish saved config to Mapflow",
			description:
				"Publish a saved session config (from finish(save=...)) as a reusable Mapflow model (appears in list-models) to run at scale via calculate-cost -> confirm -> start-processing. Returns {config, displayName, estimated_publish_price_km2, next}.",
			annotations: WRITE_SAFE,
			route: ROUTES.publish,
			inputSchema: {
				config: z
					.string()
					.max(200)
					.describe("Saved config name from finish(save=...)."),
			},
		},

		// --- App-Only UI Widget RPCs (hidden from agents by default) ---
		{
			name: "list-images",
			title: "Interactive: MyImagery card thumbnails",
			description: "Internal chat-card helper to hydrate mosaic previews.",
			annotations: READ,
			appOnly: true,
			_meta: {
				ui: {
					resourceUri: "ui://mapflow-interactive/card.html",
					visibility: ["app"],
				},
				"ui/resourceUri": "ui://mapflow-interactive/card.html",
				"openai/outputTemplate": "ui://mapflow-interactive/card.html",
				"openai/widgetAccessible": true,
			},
			route: ROUTES["list-images"],
			inputSchema: {
				mosaic: z.string().max(64).optional(),
				mosaics: z.array(z.string().max(64)).max(50).optional(),
			},
		},
		{
			name: "check-area",
			title: "Interactive: Card area check",
			description: "Internal chat-card helper to validate drawn map AOI.",
			annotations: READ,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["check-area"],
			inputSchema: {
				mosaic: z.string().max(64),
				aoi: bbox4,
			},
		},
		{
			name: "upload-refresh",
			title: "Interactive: Card upload refresh",
			description: "Internal chat-card helper to refresh upload credentials.",
			annotations: READ,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["upload-refresh"],
			inputSchema: { upload: z.string().max(40) },
		},
		{
			name: "card-delete",
			title: "Interactive: Card instant delete",
			description:
				"Internal chat-card RPC to stage direct user deletions into shared pending edits.",
			annotations: WRITE_DESTR,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["card-delete"],
			inputSchema: {
				sid: sidField(),
				ids: z.array(detRef).min(1).max(2000),
				run: runField(),
				note: z.string().max(200).optional(),
			},
		},
		{
			name: "card-undo",
			title: "Interactive: Card instant undo",
			description:
				"Internal chat-card RPC to undo the last pending edit batch.",
			annotations: WRITE_DESTR,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["card-undo"],
			inputSchema: {
				sid: sidField(),
				n: z.int().gte(1).lte(50).default(1),
			},
		},
		{
			name: "card-wand-preview",
			title: "Interactive: Card wand preview",
			description:
				"Internal chat-card RPC to preview a magic-wand polygon at image pixel (x, y).",
			annotations: READ,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["card-wand-preview"],
			inputSchema: {
				sid: sidField(),
				x: z.number(),
				y: z.number(),
				include: z.array(xyPoint).max(16).optional(),
				exclude: z.array(xyPoint).max(16).optional(),
			},
		},
		{
			name: "card-wand-accept",
			title: "Interactive: Card wand accept",
			description:
				"Internal chat-card RPC to accept a previewed wand polygon into shared pending edits.",
			annotations: WRITE_SAFE,
			appOnly: true,
			_meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
			route: ROUTES["card-wand-accept"],
			inputSchema: {
				sid: sidField(),
				previewId: z.string().max(24).optional(),
				x: z.number().optional(),
				y: z.number().optional(),
				run: runField(),
				note: z.string().max(200).optional(),
			},
		},
	];
	return tools.filter(
		(tool) => (fewshot || !tool.fewshot) && (includeAppTools || !tool.appOnly),
	);
}
