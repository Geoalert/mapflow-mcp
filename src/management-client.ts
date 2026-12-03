import * as z from "zod";
import {
	mosaicMetadataSchema,
	processingAoiSchema,
	processingMetadataSchema,
} from "./api-schemas.js";
import {
	getMosaicSchema,
	processingIdSchema,
	updateMosaicSchema,
	updateProcessingSchema,
} from "./inputs.js";
import { ApiError, type ApiTransport } from "./transport.js";

function put(fields: object): RequestInit {
	return {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(fields),
	};
}

export function createManagementClient(http: ApiTransport) {
	return {
		async updateMosaic(args: z.input<typeof updateMosaicSchema>) {
			const { mosaicId, name, tags } = updateMosaicSchema.parse(args);
			const path = `/rest/rasters/mosaic/${mosaicId}`;
			let fields: { name: string; tags: string[] };
			if (name !== undefined && tags !== undefined) {
				fields = { name, tags };
			} else {
				const current = await http.requestJson(path, mosaicMetadataSchema);
				if (current.id !== mosaicId)
					throw new ApiError(
						"Unexpected mosaic ID before update.",
						"INVALID_RESPONSE",
					);
				fields = {
					name: name ?? current.name,
					tags: tags ?? current.tags ?? [],
				};
			}
			const result = await http.requestJson(
				path,
				mosaicMetadataSchema,
				put(fields),
			);
			if (
				result.id !== mosaicId ||
				result.name !== fields.name ||
				JSON.stringify(result.tags ?? []) !== JSON.stringify(fields.tags)
			)
				throw new ApiError(
					"Mosaic update outcome is unknown. Check get-mosaic before retrying.",
					"INVALID_RESPONSE",
				);
			return result;
		},
		async deleteMosaic(args: z.input<typeof getMosaicSchema>) {
			const { mosaicId } = getMosaicSchema.parse(args);
			await http.requestJson(
				`/rest/rasters/mosaic/${mosaicId}`,
				z.object({ message: z.literal("Files deleted") }),
				{ method: "DELETE" },
			);
			return { mosaicId, archived: true as const };
		},
		async updateProcessing(args: z.input<typeof updateProcessingSchema>) {
			const { processingId, ...fields } = updateProcessingSchema.parse(args);
			const result = await http.requestJson(
				`/rest/processings/${processingId}`,
				processingMetadataSchema,
				put(fields),
			);
			if (
				result.id !== processingId ||
				(fields.name !== undefined && result.name !== fields.name) ||
				(fields.description !== undefined &&
					result.description !== fields.description)
			)
				throw new ApiError(
					"Processing update outcome is unknown. Check get-processing before retrying.",
					"INVALID_RESPONSE",
				);
			return result;
		},
		async deleteProcessing(args: z.input<typeof processingIdSchema>) {
			const { processingId } = processingIdSchema.parse(args);
			await http.requestJson(
				`/rest/processings/${processingId}`,
				z.literal("OK"),
				{ method: "DELETE" },
			);
			return { processingId, archived: true as const };
		},
		getProcessingAois(processingId: string) {
			return http.requestJson(
				`/rest/processings/${z.uuid().parse(processingId)}/aois`,
				z.array(processingAoiSchema),
			);
		},
	};
}
