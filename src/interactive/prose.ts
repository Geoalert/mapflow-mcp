// Concise workflow prose & model cards injected on demand (compressed for weak/local VLMs).

export const PROSE: Record<string, string> = {
	"fewshot-steps": `Fewshot classifies 7px cells from + and - examples (no text) into connected regions. Touching objects merge.
1. Examples (both signs required on first run): pass run(model="fewshot", add=[{"point":[x,y],"sign":"+"}, {"point":[x,y],"sign":"-"}, ...]) or polygons {"polygon":[[x,y],...],"sign":"+"} or outlines ("w1", "-r2.5"). Start with 3-5 + on varied target appearances and 4-6 - on background & lookalikes.
2. Refine: add 1-2 + on missed parts, - on spillovers, or "-r2.5" on false regions.
3. Threshold (default 0.50): Fewshot scores sit in a VERY NARROW band (0.48-0.55) -- move thr by 0.01-0.02 ONLY! Watch delta.warning: if count/coverage collapses, revert immediately with restore! Check edges with sheet(pick="boundary").
4. Scale: 0.25/0.5 for large regions (water, fields, forest, roads); 1 or 2 for small objects (set r=0 or 1, minSize~half object cells).
5. Combining with SAM3: for countable objects, do NOT count merged Fewshot blobs directly -- use combine(runs=[sam3_run, fewshot_run], mode="seed") to outline missed objects, or select(run=sam3_run, other=fewshot_run, how="outside") to spot false positives.
Verify regions with audit-points (label EVERY point 1..N) or objects with sheet(pick="random") + audit.`,

	"polish-steps": `Polish Workflow (Path 2A -- fix localized errors on an imported layer):
1. Inspect: view(sid) to see the layer and agree intent/AOI (skip waiting if user said to proceed).
2. Triage defects first (max 2 batches): call review-queue(sid, by="anomalies", rawBeside=true) -> inspect tagged suspects ([merge], [overlap], [sliver], [low_score]); if done+clean, skip editing! Otherwise fix clear defects in one batch edit(add=[[x1,y1],[x2,y2],...], delete=[...], merge=[[...]]) (one point per object inside a merged outline cuts cleanly along boundaries; never split a single object).
3. Fix localized misses & partial boundaries (max 2-3 batches):
   - Partial boundary repair: use edit(reshape=[{id, op:"add"|"erase", box, include/exclude}]) instead of full replace so already-correct edges outside box stay untouched.
   - Sparse (<100 objects, scored layer): sheet(pick="borderline", at=<lower>) -> edit(copy=["r1.b4",...]).
   - Dense/unscored misses: review-queue(sid, by="miss_hotspots", other?) -> batch edit(add=[[x,y],...], delete=[...], merge=[[...]]) on top hotspot cells; stop once cells look clean.
   - Systemic errors (bad threshold, wrong scale, cross-class overlap): STOP manual editing and escalate to Path 2B (run-mapflow-model / combine / transform)!
4. Anti-regression check & cap: before committing, inspect sheet(pick="changed", other=<before_run>) or view(diff=<before_run>, rawBeside=true) to verify no good outlines were damaged (undo if needed). Max 3-4 view zooms and 2-3 review-queue batches; watch delta.warning.
5. Verify once (sheet(pick="random") + audit if cells weren't reviewed), call finish(sid, summary=...), and if requested save-layer(sid, name=...) -> layer-status(sid, workflow=...).
6. Scale to full mosaic: if the user wants to run the polished definition at scale, call derive-recipe(sid, run=<polished>) to synthesize a publishable Path 2B run from your polished exemplars, verify it, then finish(run=<synth>, save="<name>") -> publish(config="<name>").`,
};

export const CARDS: Record<string, Record<string, unknown>> = {
	sam3: {
		finds:
			"separate countable objects with scores from short nouns + optional outline examples",
		well: "distinct countable objects (airplanes, containers, vehicles, trampolines, trains, playgrounds)",
		badly:
			"large regions >1 window_m; objects <12 px; abstract/regional classes where text returns <5 (switch to specialist or fewshot!)",
		tunes: ["texts", "scale (respect window_m!)", "thr", "maskThr", "examples"],
	},
	fewshot: {
		finds:
			"pixel-region mask from + and - examples alone (no text); touching objects merge",
		well: "regions/textures (walls, railways, bare soil, fields) and recovering recall when SAM3 text finds <5 detections",
		badly:
			"counting touching objects alone (use combine(mode='seed') with SAM3); threshold cliffs (move thr by 0.01-0.02 only!)",
		tunes: [
			"+/- examples",
			"thr (0.48-0.55 by 0.01-0.02)",
			"scale",
			"r",
			"minSize",
			"refine",
		],
	},
};
