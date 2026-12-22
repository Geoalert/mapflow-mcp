import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
	EmbeddedResource,
	ServerNotification,
	ServerRequest,
	TextContent,
} from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";
import * as api from "./api-schemas.js";
import {
	aoiSchema,
	bufferGeometry,
	geometryDetails,
	parseFootprint,
} from "./geometry.js";
import { GeometryCache, geometryOwner } from "./geometry-cache.js";
import {
	createGeometryOutput,
	geometryOutputFields,
	geometrySummarySchema,
	outputNoticeFields,
	splitGeometryOutput,
} from "./geometry-output.js";
import * as presentation from "./geometry-presentation.js";
import * as geometryTools from "./geometry-tools.js";
import * as input from "./inputs.js";
import {
	addInteractive,
	CARD_TOOL_META,
	type InteractiveConfig,
	RESULT_META,
	serverInstructions,
} from "./interactive/index.js";
import { recordToolError } from "./logging.js";
import { loggingTransport } from "./logging-transport.js";
import { createMapflowClient, type MapflowClient } from "./mapflow-client.js";
import {
	createNominatimClient,
	type NominatimClient,
} from "./nominatim-client.js";
import {
	resultOutputSchema,
	resultRequestSchema,
} from "./processing-result.js";
import {
	mapflowDataProviderSchema,
	mapflowModelSchema,
	mapflowUserLimitsSchema,
} from "./schemas.js";
import { type ApiCredentials, ApiError } from "./transport.js";
import { localUploads, type UploadService } from "./upload/http.js";
import { addUploads } from "./upload/tools.js";
import { createWebLinks } from "./web-links.js";

class LoggedMcpServer extends McpServer {
	readonly toolNames = new Set<string>();
	override connect(transport: Transport) {
		return super.connect(loggingTransport(transport, this.toolNames));
	}
}

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;
export function createServer(
	options: {
		getClient?: (extra: Extra) => MapflowClient;
		nominatim?: NominatimClient;
		allowEnvToken?: boolean;
		geometryCache?: GeometryCache;
		geometryOwner?: string;
		/** Mapflow Interactive's tools (src/interactive/), with its app's address; off without. */
		interactive?: InteractiveConfig;
		credentials?: ApiCredentials;
		uploads?: UploadService;
	} = {},
) {
	const instructions = serverInstructions(options.interactive);
	const server = new LoggedMcpServer(
		{ name: "mapflow-mcp", version: "0.2.0" },
		instructions ? { instructions } : undefined,
	);
	const clients = new Map<string, MapflowClient>();
	const links = createWebLinks();
	const projectOutput = api.projectSchema
		.omit({ workflowDefs: true })
		.extend({ url: z.url() });
	const processingOutput = api.processingOutputSchema.extend({
		url: z.url().nullable(),
	});
	const withProjectUrl = <T extends { id: string }>(value: T) => ({
		...value,
		url: links.project(value.id),
	});
	const withProcessingUrl = <T extends { id: string; projectId?: string }>(
		value: T,
		projectId?: string,
	) => ({
		...value,
		url: links.processing(value.id, value.projectId ?? projectId),
	});
	const geometryCache = options.geometryCache ?? new GeometryCache();
	const owner = (extra: Extra) => {
		if (options.geometryOwner) return options.geometryOwner;
		const token =
			extra.authInfo?.token ??
			(options.allowEnvToken === false ? undefined : Bun.env.MAPFLOW_TOKEN);
		if (!token)
			throw new ApiError(
				"Mapflow token is required for cached geometry",
				"AUTH_REQUIRED",
			);
		return geometryOwner(`api:${token}`);
	};
	const resolve = <T extends { geometry?: unknown; geometryId?: string }>(
		args: T,
		extra: Extra,
	) => geometryTools.resolveGeometry(args, geometryCache, () => owner(extra));
	const nominatim = options.nominatim ?? createNominatimClient();
	const client = (extra: Extra) => {
		if (options.getClient) return options.getClient(extra);
		const token =
			extra.authInfo?.token ??
			(options.allowEnvToken === false ? undefined : Bun.env.MAPFLOW_TOKEN);
		if (!token)
			throw new ApiError("Mapflow token is required", "AUTH_REQUIRED");
		let value = clients.get(token);
		if (!value) {
			value = createMapflowClient(token);
			if (clients.size >= 100) clients.clear();
			clients.set(token, value);
		}
		return value;
	};
	const OPEN_WORLD_TOOLS = new Set([
		"get-geoboundary",
		"search-imagery-catalog",
		"get-image-metadata",
	]);
	const compactOutputSchema = z.looseObject({});
	function register<S extends z.ZodRawShape>(
		name: string,
		description: string,
		schema: z.ZodObject<S>,
		output: z.ZodObject,
		handler: (args: z.output<z.ZodObject<S>>, extra: Extra) => unknown,
		behavior: "read" | "create" | "charge" | "update" | "delete" = "read",
		attachment?: (value: unknown) => EmbeddedResource | TextContent,
		// A card in the chat on the tool (Mapflow Interactive's on list-mosaics): its page, and what it shows.
		card?: {
			_meta: Record<string, unknown>;
			resultMeta: Record<string, unknown>;
		},
	) {
		server.toolNames.add(name);
		server.registerTool<z.ZodObject, z.ZodObject<S>>(
			name,
			{
				title: name
					.replaceAll("-", " ")
					.replace(/^./, (letter) => letter.toUpperCase()),
				description,
				inputSchema: schema,
				// Keep full runtime output validation via output.parse(raw), while exposing a lean object outputSchema
				// in tools/list so Turn-1 context isn't bloated by ~50 KB of repeated nested GeoJSON output schemas.
				outputSchema: compactOutputSchema,
				annotations: {
					readOnlyHint: behavior === "read",
					destructiveHint: ["charge", "update", "delete"].includes(behavior),
					idempotentHint: ["read", "update", "delete"].includes(behavior),
					openWorldHint: OPEN_WORLD_TOOLS.has(name),
				},
				...(card ? { _meta: card._meta } : {}),
			},
			async (args, extra) => {
				try {
					const raw = await handler(schema.parse(args), extra);
					const data = output.parse(raw);
					return {
						content: [
							{ type: "text" as const, text: JSON.stringify(data) },
							...(attachment ? [attachment(raw)] : []),
						],
						structuredContent: data,
						...(card ? { _meta: card.resultMeta } : {}),
					};
				} catch (error) {
					recordToolError(error);
					const message =
						error instanceof ApiError
							? error.message
							: error instanceof z.ZodError
								? error.issues
										.map((i) => `${i.path.join(".")}: ${i.message}`)
										.join("; ")
								: "Tool failed; check the parameters and retry read-only operations.";
					return {
						isError: true,
						content: [
							{
								type: "text" as const,
								text: JSON.stringify({
									code: error instanceof ApiError ? error.code : "TOOL_ERROR",
									message,
								}),
							},
						],
					};
				}
			},
		);
	}
	const empty = z.strictObject({});
	register(
		"list-models",
		"List account and Lab models together, including their processing blocks and kind. Use the model name for calculate-cost and start-processing. Lab models are attached to the target project automatically when starting a processing.",
		empty,
		z.object({ models: z.array(mapflowModelSchema) }),
		async (_, e) => ({ models: await client(e).getModels() }),
	);
	const redactSource = (p: Record<string, unknown>) => {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(p)) {
			if (
				(k === "previewUrl" || k === "webPreviewUrl") &&
				typeof v === "string" &&
				/(access_token=|token=|key=|tileproxy-)/i.test(v)
			) {
				continue;
			}
			out[k] = v;
		}
		return out;
	};
	register(
		"list-imagery-sources",
		"List available basemap imagery providers, zoom levels, and cr/km² prices (use provider name in calculate-cost, start-processing, quote-image, add-image).",
		empty,
		z.object({ imagerySources: z.array(mapflowDataProviderSchema) }),
		async (_, e) => ({
			imagerySources: (await client(e).getImagerySources()).map((s) =>
				redactSource(s as Record<string, unknown>),
			),
		}),
	);
	register(
		"get-limits",
		"Get fresh account limits and remaining credits.",
		empty,
		mapflowUserLimitsSchema,
		(_, e) => client(e).getLimits(),
	);
	register(
		"list-projects",
		"Find accessible projects by name or member email, with pagination.",
		input.listProjectsSchema,
		api.pageOutputSchema(projectOutput),
		async (a, e) => {
			const page = await client(e).listProjects(a);
			return { ...page, items: page.items.map(withProjectUrl) };
		},
	);
	register(
		"create-project",
		"Create a project with a name and optional description. Returns its ID for start-processing.projectId. Creates a new project on every call; on an unknown outcome check list-projects before retrying.",
		input.createProjectSchema,
		api.projectSchema.extend({ url: z.url() }),
		async (a, e) => withProjectUrl(await client(e).createProject(a)),
		"create",
	);
	register(
		"get-project",
		"Get compact project metadata (ID, name, dates, area and processing counts) by UUID or projectId='default'. Model definitions and prices are available from list-models.",
		input.getProjectSchema,
		projectOutput,
		async (a, e) => withProjectUrl(await client(e).getProject(a.projectId)),
	);
	register(
		"update-project",
		"Change a project's name and/or description. Omitted fields are preserved; an empty description clears it. Requires owner access. Returns the updated project and its Mapflow URL. On an unknown outcome check get-project before retrying.",
		input.updateProjectSchema,
		projectOutput,
		async (a, e) => withProjectUrl(await client(e).updateProject(a)),
		"update",
	);
	register(
		"delete-project",
		"Archive (soft-delete) a project, all its processings and processing templates, and cancel its running workflows. Requires owner access. The default project cannot be deleted. On an unknown outcome check get-project/list-projects before retrying.",
		input.deleteProjectSchema,
		z.object({
			projectId: z.uuid(),
			name: z.string(),
			archived: z.literal(true),
		}),
		(a, e) => client(e).deleteProject(a),
		"delete",
	);
	register(
		"list-mosaics",
		"Find uploaded My Imagery mosaics (also opens an interactive visual gallery card in chat UIs). Returns summaries without full footprints; call get-mosaic for footprint, geometryId, and nativeGsdM.",
		input.listMosaicsSchema,
		api.pageOutputSchema(api.mosaicSummarySchema),
		(a, e) => client(e).listMosaics(a),
		"read",
		undefined,
		// With Mapflow Interactive's tools, its card shows the mosaics' images on a map to pick an area on.
		options.interactive
			? {
					_meta: CARD_TOOL_META,
					resultMeta: { [RESULT_META]: { tool: "list-mosaics" } },
				}
			: undefined,
	);
	register(
		"update-mosaic",
		"Change a My Imagery mosaic name and/or replace its tags. Use [] to clear tags. Partial edits read the other field before updating; avoid concurrent edits to the same mosaic.",
		input.updateMosaicSchema,
		api.mosaicMetadataSchema,
		(a, e) => client(e).updateMosaic(a),
		"update",
	);
	register(
		"delete-mosaic",
		"Archive a My Imagery mosaic and all its images. The files are subsequently removed from storage. Check list-mosaics before retrying an uncertain deletion.",
		input.getMosaicSchema,
		z.object({ mosaicId: z.uuid(), archived: z.literal(true) }),
		(a, e) => client(e).deleteMosaic(a),
		"delete",
	);
	register(
		"update-processing",
		"Change the name and/or description of a processing. Omitted fields are preserved.",
		input.updateProcessingSchema,
		api.processingMetadataSchema,
		(a, e) => client(e).updateProcessing(a),
		"update",
	);
	register(
		"delete-processing",
		"Archive a processing and cancel its running workflows. Check list-processings before retrying an uncertain deletion.",
		input.processingIdSchema,
		z.object({ processingId: z.uuid(), archived: z.literal(true) }),
		(a, e) => client(e).deleteProcessing(a),
		"delete",
	);
	register(
		"get-processing-aois",
		"List a processing's areas of interest, ordered by AOI ID. Each valid polygon has a reusable geometryId. Use limit and offset for additional pages. Full coordinates require geometryMode=full and maxOutputBytes.",
		input.processingIdSchema.extend({
			...input.pagination,
			...geometryOutputFields,
		}),
		api
			.pageOutputSchema(
				api.processingAoiSchema.extend({
					geometry: aoiSchema.optional(),
					geometrySummary: geometrySummarySchema.nullable(),
				}),
			)
			.extend(outputNoticeFields),
		async (a, e) => {
			const {
				input: { processingId, limit, offset },
				options,
			} = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const aois = await client(e).getProcessingAois(processingId);
			aois.sort((first, second) => first.id.localeCompare(second.id));
			const items = aois
				.slice(offset, offset + limit)
				.map(({ geometry, ...metadata }) => {
					const contour = presenter.present(geometry);
					const item = {
						...metadata,
						geometrySummary: contour?.summary ?? null,
					};
					presenter.attach(item, "geometry", contour);
					return item;
				});
			return presenter.finish({
				items,
				total: aois.length,
				count: items.length,
				limit,
				offset,
				hasNext: offset + items.length < aois.length,
			});
		},
	);
	register(
		"get-image",
		"Look up one uploaded My Imagery image by UUID. Returns its mosaic ID, file metadata and footprint summary. Use the imageId as a myImagery source and geometrySummary.geometryId as the AOI for cost or processing.",
		z.strictObject({ imageId: z.uuid(), ...geometryOutputFields }),
		api.imageryFileSchema.omit({ footprint: true }).extend({
			geometry: aoiSchema.optional(),
			geometrySummary: geometrySummarySchema.nullable(),
			...outputNoticeFields,
		}),
		async (a, e) => {
			const { options } = splitGeometryOutput(a);
			const { footprint, ...metadata } = await client(e).getImage(a.imageId);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const geometry =
				typeof footprint === "string"
					? parseFootprint(footprint).geometry
					: footprint;
			const contour = presenter.present(geometry);
			const result = { ...metadata, geometrySummary: contour?.summary ?? null };
			presenter.attach(result, "geometry", contour);
			return presenter.finish(result);
		},
	);
	register(
		"get-mosaic",
		"Get mosaic metadata and a compact footprint summary with geometryId. geometryMode=simplified requests an overview; full requires explicit maxOutputBytes and may be withheld with a warning.",
		geometryTools.mosaicToolSchema,
		presentation.mosaicOutputSchema,
		async (a, e) => {
			const { options } = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const { geometry, ...metadata } = await client(e).getMosaic(a.mosaicId);
			const contour = presenter.present(geometry);
			const result = { ...metadata, geometrySummary: contour?.summary ?? null };
			presenter.attach(result, "geometry", contour);
			return presenter.finish(result);
		},
	);
	register(
		"get-mosaic-status",
		"Check mosaic data readiness, loading, failures and tile readiness. Request per-image detail only when needed.",
		input.getMosaicStatusSchema,
		api.mosaicStatusOutputSchema,
		(a, e) => client(e).getMosaicStatus(a.mosaicId, a.includeImages),
	);
	register(
		"list-processings",
		"Find processings within a project by description, status or date; newest first by default.",
		input.listProcessingsSchema,
		api.pageOutputSchema(
			api.processingSummarySchema.extend({ url: z.url().nullable() }),
		),
		async (a, e) => {
			const page = await client(e).listProcessings(a);
			return {
				...page,
				items: page.items.map((item) => withProcessingUrl(item, a.projectId)),
			};
		},
	);
	register(
		"get-processing",
		"Get processing status and progress. Use get-processing-result for GeoJSON; internal map layers are not download links.",
		input.processingIdSchema,
		processingOutput,
		async (a, e) =>
			withProcessingUrl(await client(e).getProcessing(a.processingId)),
	);
	register(
		"get-processing-result",
		"Retrieve a completed processing's complete GeoJSON file. Default delivery=resource returns an embedded MCP resource: save its complete contents using fileName and provide the resulting .geojson file to the user. Do not paste the GeoJSON into the conversation. Use delivery=text only when the client cannot consume embedded resources or inline text is specifically required. WARNING: text delivery consumes model context and may be truncated by the client; verify completeness before saving. maxResultBytes limits UTF-8 file size (default 65536, maximum 5242880); explicitly increase it if needed for the complete file. Embedded resources may also consume context depending on the client. Oversized files fail without partial content. Requires processing access; the resource URI is not a public download URL, and the client must save the file.",
		resultRequestSchema,
		resultOutputSchema.omit({ text: true }),
		(a, e) => client(e).getProcessingResult(a),
		"read",
		(raw) => {
			const result = resultOutputSchema.parse(raw);
			if (result.delivery === "text")
				return { type: "text", text: result.text };
			return {
				type: "resource",
				resource: {
					uri: result.resourceUri,
					mimeType: result.mimeType,
					text: result.text,
				},
			};
		},
	);
	register(
		"get-processing-statistics",
		"Get current result counts, areas and lengths by class. Only READY means final numbers. Group areas can overlap; do not sum them as union area.",
		input.processingIdSchema,
		api.statisticsOutputSchema,
		(a, e) => client(e).getProcessingStatistics(a.processingId),
	);
	register(
		"search-imagery-catalog",
		"Search imagery by geometry or cached geometryId and filters without changing any selection. Contours and preview geometries are compact summaries by default; geometryMode=simplified requests overviews, full requires explicit maxOutputBytes and may be withheld with a warning. Results are paginated: use sortBy/sortOrder for the user's selection criterion and follow hasNext with offset + count before claiming the best image across all matches. Unknown and inactive provider names are rejected. Resolution is meters per pixel; angles are degrees.",
		geometryTools.searchCatalogToolSchema,
		presentation.catalogOutputSchema,
		async (a, e) => {
			const { input: args, options } = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const result = await client(e).searchImageryCatalog(
				input.searchCatalogSchema.parse(resolve(args, e)),
			);
			return presenter.finish({
				...result,
				items: result.items.map((image) =>
					presentation.presentImage(image, presenter),
				),
			});
		},
	);
	register(
		"get-image-metadata",
		"Get catalog image metadata and compact footprint/preview summaries by opaque image ID. geometryMode=simplified requests overview contours; full requires explicit maxOutputBytes and may be withheld with a warning. Use previews (each with a contour summary and url) for composite imagery such as Roscosmos; previewUrl alone can be incomplete. Pass dataProvider and zoom from search-imagery-catalog to disambiguate variants. ArcGIS World Imagery (dataProvider=arcgis_world_imagery) does not support lookup by ID; use the metadata returned by search-imagery-catalog instead. Use dataProvider=maxar only for the legacy Maxar catalog.",
		geometryTools.imageMetadataToolSchema,
		presentation.imageOutputSchema,
		async (a, e) => {
			const { input: args, options } = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const image = await client(e).getImageMetadata(args);
			if (!image) throw new ApiError("Image not found", "NOT_FOUND");
			return presenter.finish(presentation.presentImage(image, presenter));
		},
	);
	register(
		"get-geoboundary",
		"Search OpenStreetMap for a place. Ambiguous point matches return compact place choices and suggested queries; region boundaries are not silently substituted for cities. Points and lines require an explicit positive bufferMeters. Returns a cached geometryId and summary; geometryMode=simplified requests an overview; geometryMode=full requires explicit maxOutputBytes and may be withheld with a warning. IDs expire after inactivity or server restart. Polygon geometry is not silently simplified.",
		geometryTools.geoboundaryToolSchema,
		geometryTools.cachedGeometrySchema.extend({
			displayName: z.string(),
			osmId: z.number().optional(),
			osmType: z.string().optional(),
			appliedBufferMeters: z.number(),
		}),
		async (a, e) => {
			const { options } = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const found = await nominatim.searchBoundary(
				a.query,
				Boolean(a.bufferMeters && a.bufferMeters > 0),
			);
			if (!found?.geojson)
				throw new ApiError("No geometry found for this place", "NOT_FOUND");
			const geometry = found.geojson;
			if (
				geometry.type !== "Polygon" &&
				geometry.type !== "MultiPolygon" &&
				!(a.bufferMeters && a.bufferMeters > 0)
			)
				throw new ApiError(
					"A point or line requires an explicit positive bufferMeters",
					"BUFFER_REQUIRED",
				);
			const details =
				a.bufferMeters && a.bufferMeters > 0
					? bufferGeometry(geometry, a.bufferMeters)
					: geometryDetails(geometry);
			const contour = presenter.present(details.geometry);
			if (!contour) throw new ApiError("Invalid boundary", "INVALID_RESPONSE");
			const result = {
				...contour.summary,
				displayName: found.display_name,
				osmId: found.osm_id,
				osmType: found.osm_type,
				appliedBufferMeters: a.bufferMeters ?? 0,
			};
			presenter.attach(result, "geometry", contour);
			Object.assign(result, contour.summary);
			return presenter.finish(result);
		},
	);
	register(
		"buffer-aoi",
		"Buffer geometry or geometryId by distanceMeters. Returns a new cached geometryId and summary without changing the original. geometryMode=simplified requests an overview; geometryMode=full requires explicit maxOutputBytes and may be withheld with a warning. Recalculate cost for the new ID.",
		geometryTools.bufferAoiToolSchema,
		geometryTools.cachedGeometrySchema.extend({
			appliedBufferMeters: z.number(),
		}),
		(a, e) => {
			const { input: args, options } = splitGeometryOutput(a);
			const presenter = createGeometryOutput(geometryCache, owner(e), options);
			const resolved = input.bufferAoiSchema.parse(resolve(args, e));
			const details = bufferGeometry(
				resolved.geometry,
				resolved.distanceMeters,
			);
			const contour = presenter.present(details.geometry);
			if (!contour) throw new ApiError("Invalid buffer", "INVALID_RESPONSE");
			const result = {
				...contour.summary,
				appliedBufferMeters: details.appliedBufferMeters,
			};
			presenter.attach(result, "geometry", contour);
			Object.assign(result, contour.summary);
			return presenter.finish(result);
		},
	);
	register(
		"calculate-cost",
		"Accept geometry or cached geometryId (or areaSqKm for a preliminary estimate). Estimate credits, separating imagery and processing costs. Estimates without geometry or source are preliminary. Recalculate after changing any launch parameter.",
		geometryTools.calculateCostToolSchema,
		api.costOutputSchema,
		(a, e) =>
			client(e).calculateCost(
				input.calculateCostRequestSchema.parse(resolve(a, e)),
			),
	);
	register(
		"start-processing",
		"Start a paid processing for geometry or cached geometryId using the specified model and imagery. Charges account credits and creates a new processing on each call. A Lab model is first attached to the target project (the default project when projectId is omitted) and added to its model selection; account preferences are unchanged. calculate-cost estimates the price without attaching models. Partial mosaic failures are returned as warnings. An expired geometryId requires a fresh geometry and estimate. A timeout leaves the outcome unknown; list-processings can locate the processing before any retry.",
		geometryTools.createProcessingToolSchema,
		processingOutput.extend({ warnings: z.array(z.string()) }),
		async (a, e) =>
			withProcessingUrl(
				await client(e).createProcessing(
					input.createProcessingRequestSchema.parse(resolve(a, e)),
				),
				a.projectId,
			),
		"charge",
	);
	const credentials = (extra: Extra): ApiCredentials | undefined =>
		options.credentials ??
		extra.authInfo?.token ??
		(options.allowEnvToken === false ? undefined : Bun.env.MAPFLOW_TOKEN);
	const status = addUploads(
		server,
		options.uploads ?? localUploads(),
		(extra) => {
			const given = credentials(extra);
			if (!given)
				throw new ApiError("Mapflow token is required", "AUTH_REQUIRED");
			return { owner: owner(extra), credentials: given };
		},
		!!options.interactive,
	);
	if (options.interactive)
		addInteractive(
			server,
			options.interactive,
			credentials,
			status,
			(id, extra) => geometryCache.get(owner(extra), id),
		);
	return server;
}
