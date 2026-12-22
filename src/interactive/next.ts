// Accurate next-step hints worded for the model, aligned with the current tool schemas.

import { CARDS, PROSE } from "./prose.js";

type Values = Record<string, unknown>;

export function pyRepr(value: unknown): string {
	const s = String(value);
	const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
	let out = s
		.replaceAll("\\", "\\\\")
		.replaceAll("\n", "\\n")
		.replaceAll("\r", "\\r")
		.replaceAll("\t", "\\t");
	if (quote === "'") out = out.replaceAll("'", "\\'");
	return `${quote}${out}${quote}`;
}

const str = (value: unknown) =>
	value === null || value === undefined ? "None" : String(value);

const UPLOAD_AGAIN: Record<string, string> = {
	"same-link": "the same link takes the file again until it expires",
	"new-link": "upload-image makes a new link",
	attachment:
		"upload-image with the attachment tries again, or without it gives a link",
};

export const WORDS: Record<string, (v: Values) => string> = {
	"list-sessions-local": () =>
		'start-session(image=<image>, copyQuery={"config": "<name>"}) starts from a config; publish(config=...) registers it in list-models for calculate-cost -> start-processing',
	"list-sessions": () =>
		"start-session(image=<session image handle>) reopens an existing session; get-session(sid) inspects one session; a new session comes from list-mosaics or list-imagery-sources -> quote-image -> add-image",
	"list-images": () =>
		"use list-mosaics to browse MyImagery mosaics and view-mosaic/select-area to pick an area",
	"list-images-empty": () =>
		"no mosaics in MyImagery yet: upload-image uploads a GeoTIFF",
	"satellite-job": () => "follow it with image-status(job=...)",
	"upload-card": () =>
		"in claude.ai and ChatGPT the user picks the file on the card; give them upload_url too. Then image-status(upload=..., waitSeconds=15) until ready.",
	"view-mosaic-ok": () =>
		"quote-image or add-image with this mosaic and aoi creates the session image",
	"view-mosaic-change": (v) => `change the area: ${str(v.problem)}`,
	"view-mosaic-agree": () =>
		'agree an area as cells ("B2:D4", with same region) or [west, south, east, north] (note mosaic.native_gsd_m is native imagery resolution, not view.preview_gsd_m), then quote-image / add-image',
	"select-area": (v) => {
		const how = v.marked
			? `whole mosaic fits (${str(v.tiles)} tiles at ×1)`
			: "user draws a <=5 km² area on the map card";
		return `map card shown in chat (${how}). Once confirmed, call add-image(mosaic, aoi), image-status(waitSeconds=15), and start-session. Without a card, use view-mosaic.`;
	},
	"add-image": (v) => {
		let after = `image-status(image=${pyRepr(v.image)}, waitSeconds=15) until ready, then start-session(image=${pyRepr(v.image)})`;
		if (v.processing !== undefined && v.processing !== null) {
			const status = v.processingStatus;
			after +=
				`, then import-layer(sid, processing=${pyRepr(v.processing)})` +
				(status === "OK"
					? ""
					: ` once the processing finishes (currently ${str(status)})`);
		}
		return after;
	},
	"add-image-confirm": (v) => {
		const price = str(v.priceCredits);
		const balance =
			typeof v.balance === "number"
				? ` Current balance: ${v.balance} credits.`
				: "";
		if (v.enoughCredits === false)
			return `This session costs ${price} credits.${balance} Not enough credits; suggest topping up or choosing a smaller area.`;
		return `Tell the user this session costs ${price} credits.${balance} Wait for their explicit confirmation, then call add-image again with confirmPrice=${price}.`;
	},
	"upload-ready": (v) =>
		`image is ready in mosaic ${pyRepr(v.mosaicName)} (${str(v.mosaicId)}): call add-image(mosaic=${pyRepr(v.mosaicId)}) (or select-area / view-mosaic if >5 km²)`,
	"upload-processing": () =>
		"MyImagery is processing the GeoTIFF: call image-status(upload=..., waitSeconds=15)",
	"upload-receiving": () =>
		"upload in progress: call image-status(upload=..., waitSeconds=15)",
	"upload-failed": (v) =>
		`upload failed: ${str(v.error).replace(/\.+$/, "")}. ${UPLOAD_AGAIN[String(v.again)] ?? ""}`,
	"upload-expired": () =>
		"upload link expired: call upload-image for a new one",
	"upload-send": () =>
		"send the GeoTIFF via upload_url (code sandbox, user drop on chat card, or local curl), then image-status(upload=..., waitSeconds=15) until ready",
	"start-session": (v) =>
		"share live_url and call view(sid). Check specialists[] FIRST: if a specialist matches the target class (buildings/roofs/garages, crowns/trees, roads, water, solars, pools, forest, fields), call mapflow-models(sid) and run-mapflow-model first; else SAM3/Fewshot. " +
		(v.copied
			? "Query copied: run it and inspect."
			: "State interpretation and wait for user OK before set-intent (unless user told you to proceed).") +
		(v.kind === "fewshot" ? " Follow model.workflow for Fewshot steps." : ""),
	wait: (v) => `wait(sid, run="${str(v.run)}", timeout=45) for the rest`,
	"fewshot-uses": (v) =>
		`Compare with compare-runs(sid) or apply: select(run="${str(v.main)}", other="${str(v.run)}", how="outside") to spot false positives, or combine(runs=["${str(v.main)}", "${str(v.run)}"], mode="seed") to outline missed objects.`,
	"mapflow-models": () =>
		"Run matching specialist(s) with run-mapflow-model(sid, model, dstRes, params, switches) respecting each model's param scale (0-255 int vs 0-1 float vs 0 binary). Compare runs with compare-runs(sid), combine with SAM3/other specialists via combine(fill/intersect/subtract/merge), filter/clean via transform, verify with sheet/audit, then finish.",
	"mapflow-models-none": () =>
		"No specialist models enabled here: use SAM3 (countable objects) or Fewshot (regions/textures/when SAM3 text finds <5).",
	"run-mapflow-model": () =>
		"Inspect with sheet/view, compare against other runs with compare-runs(sid), tune dstRes/params/switches or combine(fill/intersect/subtract) with SAM3/another specialist, clean with transform, verify with sheet(pick='random') + audit, then finish.",
	"label-points": (v) =>
		`Label EVERY point 1..N as in/out/unsure from the crosshair crops, then call audit-points(sid, run="${str(v.run)}", audit="${str(v.audit)}", labels={"1":"in",...}).`,
	"polish-layer": () =>
		'Polish: review-queue(by="anomalies") -> batch edit(...) -> review-queue(by="miss_hotspots") if misses remain -> random sheet & audit -> finish.',
	"import-layer-send": () =>
		"in claude.ai and ChatGPT the user drops a .geojson, .gpkg, or zipped .shp onto the card (or sends it to upload_url via curl); once uploaded, inspect the new run with view/review-queue",
	"save-layer-state": (v) =>
		`Import running: poll layer-status(sid, workflow=${str(v.workflow)}) until OK.`,
	finish: (v) =>
		"Report final count/area, precision & recall estimates, model/params, and export links" +
		(v.offerSave
			? '; offer finish(save="name") to save a reusable config for publish.'
			: ""),
	"publish-mapflow": (v) =>
		`Published as "${str(v.displayName)}" in list-models. To run over a mosaic: get-mosaic -> calculate-cost(wdName="${str(v.displayName)}", geometryId=..., source={"type":"myImagery","mosaicId":...}) -> wait for user confirmation -> start-processing.`,
	"publish-scale": (v) =>
		`Published config "${str(v.config)}" is ready in list-models: run calculate-cost -> user confirmation -> start-processing with wdName and source.`,
	"run-at-scale-started": () =>
		"Check processing status with get-processing(processingId=...).",
	"run-at-scale-running": () => "Still running; check get-processing shortly.",
	selection: (v) =>
		`Inspect with sheet(selection="${str(v.selection)}"); edit with edit(delete=["${str(v.selection)}"]) or edit(label={"ids":["${str(v.selection)}"],"to":"..."}), or transform(selection="${str(v.selection)}", ...).`,
	"selection-diverse": (v) => {
		const ids = Array.isArray(v.ids) ? JSON.stringify(v.ids) : '["r1.1", ...]';
		const run = str(v.run);
		const sel = str(v.selection);
		return `Pass these clean exemplars to run(add=${ids}) for SAM3 (or run(model="fewshot", add=[...ids, {"point":[x,y],"sign":"-"}, ...]) with negative background points), inspect new detections with sheet(run="r2", pick="not_in", other="${run}"), and merge via combine(runs=["${run}", "r2"], mode="fill"). Or inspect them first with sheet(selection="${sel}").`;
	},
	"seed-judge": (v) =>
		`Inspect with sheet(selection="${str(v.selection)}"); delete if mostly wrong: edit(delete=["${str(v.selection)}"]).`,
	"seed-left": (v) =>
		`combine(runs=["${str(v.run)}", "${str(v.regions)}"], mode="seed") processes the remaining ${str(v.left)} seeds.`,
	"review-cells": () =>
		"Apply fixes for this cell in one batch with edit(delete=[...], add=[[x,y],...], merge=[[...]]), then call review-queue(sid) for the next cell.",
	"review-large": () =>
		"For merged outlines (waist/lobes/multiple tops), cut in one batch with edit(add=[[x1,y1],[x2,y2],...], delete=[...]) (one point per real object inside it), then call review-queue(sid) for the next batch.",
	"review-disagreements": () =>
		"Apply fixes in one batch with edit(delete=[...], copy=[...]), then call review-queue(sid) for the next batch.",
	"review-anomalies": () =>
		"Inspect tagged suspects ([merge], [overlap], [sliver], [low_score]): fix clear defects in one batch with edit(delete=[...], add=[[x1,y1],[x2,y2],...], merge=[[...]]) (one point per object inside a merged outline cuts it; skip clean items), then call review-queue(sid) for the next batch or stop if clean.",
	"review-miss-hotspots": () =>
		"Highest-miss-density cell shown first: add missed objects or fix errors in one batch with edit(add=[[x,y],...], delete=[...], merge=[[...]]), then call review-queue(sid) for the next hotspot cell (stop once cells look clean).",
	"derive-recipe": (v) =>
		v.publishable
			? `Publishable run ${str(v.run)} synthesized from ${str(v.sourceRun)} (F1=${str(v.f1)} vs polished). Verify with sheet(run="${str(v.run)}", pick="random") + audit, then finish(sid, run="${str(v.run)}", save="<name>") -> publish(config="<name>") to run at scale.`
			: `Synthesized run ${str(v.run)} from ${str(v.sourceRun)} (F1=${str(v.f1)}); recipe has stops, inspect with get-session(sid).`,
};

const isStep = (value: unknown): value is Values & { step: string } =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	typeof (value as Values).step === "string" &&
	((value as Values).step as string) in WORDS;

export function wordNext(value: unknown): unknown {
	if (Array.isArray(value) && value.length > 0 && value.every(isStep))
		return value.map((v) => wordNext(v)).join("; ");
	if (isStep(value)) {
		const { step, ...values } = value;
		return WORDS[step]?.(values) ?? "";
	}
	return value;
}

export function worded(
	result: Record<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = { ...result };
	if ("next" in out) out.next = wordNext(out.next);
	if (typeof out.model === "object" && out.model !== null) {
		const m = out.model as Record<string, unknown>;
		if (typeof m.workflow === "string" && m.workflow in PROSE)
			out.model = { ...m, workflow: PROSE[m.workflow] };
	}
	if (Array.isArray(out.models))
		out.models = out.models.map((item) => {
			if (typeof item !== "object" || item === null) return item;
			const m = item as Record<string, unknown>;
			if (typeof m.model_card === "string" && m.model_card in CARDS) {
				const { model_card, ...rest } = m;
				return { ...rest, ...CARDS[model_card] };
			}
			return item;
		});
	return out;
}
