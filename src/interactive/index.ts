// Mapflow Interactive's tools, prompts, and card wired onto the joint MCP server.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
	CallToolResult,
	ServerNotification,
	ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";
import { recordToolError } from "../logging.js";
import { type ApiCredentials, ApiError } from "../transport.js";
import {
	BRAND,
	CARD_MIME,
	CARD_URI,
	cardMeta,
	cardPage,
	RESULT_META,
} from "./card.js";
import { callApp, type Envelope, Refusal } from "./client.js";
import type { InteractiveConfig } from "./config.js";
import { worded } from "./next.js";
import { PROSE } from "./prose.js";
import {
	find_objects,
	instructions,
	PROMPTS,
	polish_results,
} from "./texts.js";
import { interactiveTools, ROUTES } from "./tools.js";

export { CARD_TOOL_META, CARD_URI, RESULT_META } from "./card.js";
export { type InteractiveConfig, readInteractiveConfig } from "./config.js";

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/** Front-loaded 3-path routing table (first ~480 chars) so both Claude Code (4,096-char cap)
 * and OpenAI (512-char front-load) receive the complete routing & interactive guidance untruncated. */
export const JOINT_INSTRUCTIONS = [
	"Mapflow + Mapflow Interactive MCP. Route every object-detection request via 3 paths:",
	"- Path 1 (Standard Processing — default for known classes in list-models: buildings, roads, forest/trees, entitled Lab models; note Water is a block in [multi] or a Path 2B/3 specialist): list-models -> get-mosaic (check nativeGsdM & geometryId) -> calculate-cost -> ask user confirmation -> start-processing. Do NOT open an interactive session for routine known-class requests.",
	"- Path 2A (Polish localized misses/merges on a processing): add-image(processing=...) -> image-status -> start-session -> import-layer -> review-queue + edit -> finish -> save-layer -> layer-status.",
	"- Path 2B (Re-fit systematic failure / cross-class overlap): add-image(<=5 km²) -> start-session -> mapflow-models -> run-mapflow-model + combine/transform -> verify -> finish(save) -> publish -> calculate-cost -> confirm -> start-processing.",
	"- Path 3 (Custom/unseen class): add-image(<=5 km²) -> start-session -> check specialists[] first, else SAM3/Fewshot -> compare-runs/combine -> verify -> finish.",
].join("\n");

/** Combined serverInstructions: <=2,200 chars total (well under Claude Code's 4,096-char cap). */
export function serverInstructions(
	config?: InteractiveConfig,
): string | undefined {
	return config
		? `${JOINT_INSTRUCTIONS}\n\n${instructions(config.fewshot)}`
		: undefined;
}

const toolError = (code: string, message: string): CallToolResult => ({
	isError: true,
	content: [{ type: "text", text: JSON.stringify({ code, message }) }],
});

export function render(answer: Envelope): CallToolResult {
	const content: CallToolResult["content"] = [
		{ type: "text", text: JSON.stringify(worded(answer.result)) },
	];
	for (const picture of answer.pictures)
		content.push({
			type: "image",
			data: picture.data,
			mimeType: picture.mimeType,
		});
	const prose = answer.steps ? PROSE[answer.steps] : undefined;
	if (prose) content.push({ type: "text", text: prose });
	const meta: Record<string, unknown> = {};
	if (answer.card) meta[RESULT_META] = answer.card;
	if (answer.pictureUrl)
		meta["mapflow-interactive/image_url"] = answer.pictureUrl;
	return { content, ...(Object.keys(meta).length ? { _meta: meta } : {}) };
}

export function addInteractive(
	server: McpServer & { toolNames: Set<string> },
	config: InteractiveConfig,
	credentials: (extra: Extra) => ApiCredentials | undefined,
	uploadStatus: (token: string, extra: Extra) => Promise<CallToolResult>,
	resolveGeometryId?: (id: string, extra: Extra) => unknown,
) {
	for (const tool of interactiveTools(config.fewshot)) {
		if (server.toolNames.has(tool.name))
			throw new Error(`tool ${tool.name} is a name of this server's`);
		server.toolNames.add(tool.name);
		server.registerTool(
			tool.name,
			{
				title: tool.title,
				description: tool.description,
				inputSchema: z.strictObject(tool.inputSchema),
				annotations: tool.annotations,
				...(tool._meta ? { _meta: tool._meta } : {}),
			},
			async (args, extra) => {
				const given = credentials(extra);
				if (!given)
					return toolError("AUTH_REQUIRED", "Mapflow token is required");
				const rawArgs = { ...(args as Record<string, unknown>) };
				// Bridge cached platform geometryId -> GeoJSON aoi on add-image & quote-image
				if (
					(tool.name === "add-image" || tool.name === "quote-image") &&
					typeof rawArgs.geometryId === "string"
				) {
					if (rawArgs.aoi !== undefined) {
						return toolError(
							"INVALID_ARGUMENT",
							"Pass either aoi or geometryId, not both.",
						);
					}
					if (!resolveGeometryId) {
						return toolError(
							"INVALID_ARGUMENT",
							"geometryId cache is unavailable; pass aoi directly.",
						);
					}
					try {
						rawArgs.aoi = resolveGeometryId(rawArgs.geometryId, extra);
						delete rawArgs.geometryId;
					} catch (err) {
						return toolError(
							"INVALID_ARGUMENT",
							err instanceof Error
								? err.message
								: "Expired or unknown geometryId; fetch fresh geometry via get-mosaic or get-geoboundary.",
						);
					}
				}
				const upload =
					tool.name === "image-status" || tool.name === "upload-refresh"
						? rawArgs.upload
						: undefined;
				if (typeof upload === "string" && upload.startsWith("mf-"))
					return uploadStatus(upload, extra);
				const [route, sent] =
					upload && tool.name === "image-status"
						? [ROUTES["upload-status"], { upload }]
						: [tool.route, rawArgs];
				try {
					return render(await callApp(config, route, sent, given, extra));
				} catch (error) {
					recordToolError(error);
					if (error instanceof Refusal)
						return {
							isError: true,
							content: [{ type: "text", text: error.message }],
						};
					return error instanceof ApiError
						? toolError(error.code, error.message)
						: toolError(
								"TOOL_ERROR",
								`Call to ${tool.name} failed; inspect parameters (or call get-session / list-sessions) and retry.`,
							);
				}
			},
		);
	}
	const texts: Record<string, (fewshot: boolean) => string> = {
		"find-objects": find_objects,
		"polish-results": polish_results,
	};
	for (const [name, text] of Object.entries(texts)) {
		const prompt = PROMPTS[name as keyof typeof PROMPTS];
		const task = prompt.arguments?.[0];
		server.registerPrompt(
			name,
			{
				title: prompt.title,
				description: prompt.description,
				argsSchema: {
					task: z
						.string()
						.optional()
						.describe(task?.description ?? ""),
				},
			},
			({ task: goal }) => ({
				description: prompt.description,
				messages: [
					{
						role: "user",
						content: {
							type: "text",
							text:
								(goal ? `${goal}\n\n` : "") +
								text(config.fewshot),
						},
					},
				],
			}),
		);
	}
	server.registerResource(
		"interactive-card",
		CARD_URI,
		{ title: BRAND, mimeType: CARD_MIME },
		async () => ({
			contents: [
				{
					uri: CARD_URI,
					mimeType: CARD_MIME,
					text: await cardPage(config, BRAND),
					_meta: cardMeta(config),
				},
			],
		}),
	);
}
