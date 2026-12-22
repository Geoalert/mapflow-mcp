// Concise, non-truncating serverInstructions (<=1,800 chars total with JOINT_INSTRUCTIONS)
// and specialist-first workflow prompts for weak & strong tool-calling VLMs.

export const instructions = (fewshot: boolean): string =>
	`Interactive Sessions (Path 2A/2B/3, <=5 km² sample AOI):
1. Intake: list-mosaics (shows visual gallery card in chat) -> get-mosaic (gives geometryId & nativeGsdM) -> quote-image (check credits) -> add-image(mosaic, optional aoi/geometryId; or provider+aoi; or processing) -> image-status(waitSeconds=15) -> start-session (takes .vrt handle, NOT mosaic UUID!).
2. Model Routing (CHECK SPECIALISTS FIRST!): start-session returns specialists[] and scales[].
   - Matching specialist (instance: buildings [roofs/houses/sheds/garages], crowns [trees], swimming-pools; semantic masks: roads, water, solars [utility/ground solar farms — for small individual rooftop solar panels start with SAM3 instead!], forest, fields, constructions, built-up): treat specialists as a strong fast CANDIDATE (not an automatic winner!). Run matching specialist FIRST, AND for countable individual objects (dense residential roofs, garages, rooftop panels) ALSO run 1 SAM3 pass and compare with compare-runs(sid) + sheet(pick='not_in') — pick whichever finds more real separated objects or combine(mode='fill')! Check each model's param scale (0-255 int vs 0-1 float vs 0 binary).
   - Custom countable objects (airplanes, containers, vehicles, trampolines, trains, playgrounds, individual rooftop solar panels): run SAM3 (run(texts=[...])). If random sheet precision <80% with high recall, RAISE thr (e.g. 0.65-0.75); if precision >85% with misses, LOWER thr (0.25-0.35).
   - ${fewshot ? "Regions/textures OR if SAM3 text returns <5 detections: switch IMMEDIATELY to specialist or run(model='fewshot', add=[+ and - examples]). NEVER pan manually 10+ times!" : "If SAM3 text returns <5 detections: try broader nouns, coarser/finer scale, or 2-3 wand examples. NEVER pan manually 10+ times!"}
3. Scale & Combine: check scales[].window_m (objects must be <0.5*window_m; use 0.25/0.5 for huge objects on <0.1m imagery; use scale=2 for small/dense objects <30px at x1 when scales[2].tiles<=400; NEVER jump to scale=4 unless objects <15px and tiles<=64). Compare 2+ runs with compare-runs(sid). Combine with combine(fill/intersect/subtract/merge — subtract works on objects AND regions, e.g. crowns minus roads). Clean/filter with transform(op='filter'|'simplify'|'regularize_buildings'|...) — NEVER use dissolve/closing on countable individual objects, and whenever a filter drops >=15% of detections ALWAYS check sheet(run=parent, pick='not_in', other=filtered) so you don't discard real targets!
4. Budget & Verify: max 3-4 view zooms and 2-3 review-queue + batch edit rounds. Watch delta.warning so you never regress from your best run! Verify once (sheet(pick='random') + audit${fewshot ? " or audit-points for regions" : ""}), then finish(sid, summary, save?).`;

export const find_objects = (fewshot: boolean): string =>
	`Find and outline objects/regions on aerial or satellite imagery in Mapflow Interactive (Path 3 custom classes or Path 2B specialist refit & composition; normal known-class requests go via Path 1: list-models -> calculate-cost -> confirm -> start-processing).

STEP 1 — INTAKE & SESSION
- Existing session image (.vrt from list-sessions): start-session(image=...) directly.
- New session from MyImagery: list-mosaics -> get-mosaic (gives geometryId & nativeGsdM) -> quote-image -> add-image(mosaic, optional aoi/geometryId; whole mosaic defaults if <=5 km²) -> image-status(waitSeconds=15) -> start-session -> view(sid). Share live_url.
- Note: view-mosaic returns mosaic.native_gsd_m (true imagery resolution) vs view.preview_gsd_m (thumbnail resolution). Always use native_gsd_m for model resolution checks.

STEP 2 — INTENT (brief, 3-4 lines)
- State what counts + edge cases, AOI, objects vs regions, and stopping criteria. Wait for user OK before set-intent UNLESS the user said to proceed autonomously (then call set-intent with your stated assumption and continue).

STEP 3 — MODEL CHOICE (CHECK SPECIALISTS FIRST — DO NOT DEFAULT BLINDLY TO SAM3!)
Inspect start-session.specialists[] immediately:
1. SPECIALIST MATCH -> call mapflow-models(sid) and run-mapflow-model FIRST!
   - INSTANCE specialists (separate individual objects):
     * buildings, roofs, houses, slum structures -> model="buildings" (for subtypes like garages/sheds, filter by maxArea/minArea or compare with SAM3!)
     * trees, tree crowns, individual trees -> model="crowns"
     * swimming pools -> model="swimming-pools"
   - SEMANTIC MASK specialists (connected regions — merge touching objects):
     * roads -> model="roads" | water -> model="water" | forest -> model="forest" | fields -> model="fields" | construction -> model="constructions" | built-up -> model="built-up" | utility/ground solar farms -> model="solars" (for small individual residential rooftop solar panels, start with SAM3 instead of solars!)
   - ALWAYS check each model's param scale from mapflow-models: buildings/roads/water take 0-255 integer thresholds; crowns takes foreground_threshold (0-1), expected_radius_px, h_maxima_threshold; solars/forest/built-up/constructions are binary masks (threshold=0); swimming-pools takes 0-1 float.
   - CRITICAL FOR COUNTABLE OBJECTS (NO SPECIALIST BIAS!): treat a specialist as a fast CANDIDATE, NOT an automatic winner! Whenever a specialist is a semantic mask OR merges touching buildings/roofs, ALWAYS also run 1 SAM3 pass (respecting scales[].window_m) and call compare-runs(sid) + sheet(run=<higher_count>, pick="not_in", other=<lower_count>). If >=50% of the extra detections are real separated targets, PICK THE HIGHER-RECALL RUN or combine(runs=[higher, lower], mode="fill") — NEVER prefer a lower-recall/merged specialist run just because it is a specialist! NEVER use transform(op="dissolve") or "closing" on countable individual objects!
   - Tune 1-2 specialist parameter/dstRes variations (e.g. for crowns try adjusting expected_radius_px & foreground_threshold; for roads/buildings try threshold +-30). Combine with SAM3 via combine(mode="fill") if recall lags, or combine(mode="subtract") to cut out cross-class false positives (e.g. subtract roads from crowns/buildings)!
2. COUNTABLE CUSTOM OBJECTS (no specialist: airplanes, containers, vehicles, trampolines, trains, playgrounds, individual rooftop solar panels):
   - Start with SAM3: run(texts=[1-2 plain nouns, try plural + synonym], scale=<from Step 4>, thr=0.5).
   - Check recall & precision quickly via 1 overview + 1 sheet(pick="random") + 1 sheet(pick="borderline", at=0.35).
   - If precision is high (>85%) but recall is low -> LOWER thr (0.25-0.35).
   - If random sheet shows precision <80% (many obvious false positives) while recall is high -> RAISE thr decisively (e.g. 0.5 -> 0.65 or 0.70) and verify on a fresh sheet!
   - If SAM3 text returns <5 detections -> DO NOT manually pan/wand! Immediately check if a specialist fits (e.g. buildings for garages/sheds)${fewshot ? ' or switch to run(model="fewshot", add=[3-5 + points/polygons, 4-6 - points])' : " or add 2-3 wand examples"}.
3. CONTINUOUS REGIONS / TEXTURES (railways, walls, bare soil, no specialist):
   - Try SAM3 at lower thr (0.3-0.4) at coarser scale (0.5/1)${fewshot ? ' AND/OR run(model="fewshot", add=[+ and - examples]) (move Fewshot thr by 0.01-0.02 only!)' : ""}. Compare with compare-runs(sid)!

STEP 4 — SCALE RULE (USE start-session.scales[].window_m!)
- Every entry in scales[] gives {scale, gsd_m, window_m, tiles}.
- Objects MUST be smaller than 0.5 * window_m and ideally 40-100 px across at the chosen scale.
- Large objects (playgrounds, sports fields, large water/forest, 30-100m) on high-res imagery (<0.15 m/px): use COARSER scale 0.5 or 0.25 so the whole object fits in one window and tiles stay small!
- Medium objects (buildings, crowns, trains, airplanes): scale 1 or 2.
- Small or dense objects (<30 px across at x1, e.g. vehicles, containers, trampolines, dense slum roofs, small rooftop solar panels): try scale=2 whenever scales[2].tiles <= 400!
- NEVER use scale=4 unless objects are tiny (<15 px at x1) AND scales[4].tiles <= 64!

STEP 5 — COMPARE, COMBINE & TRANSFORM (BEAT SINGLE-PASS RUNS!)
- Whenever you have 2+ ready runs, call compare-runs(sid) to compare counts, area_m2, scores, and overlap!
- combine(runs=[a, b], mode=...):
  * fill: adds objects from b that a missed (great for specialist + SAM3 recall boost!).
  * intersect / vote: keeps agreed objects to kill false positives.
  * subtract: cuts runs[1..] polygons out of runs[0] — works on BOTH objects AND regions (e.g. crowns or buildings minus roads!).
  * ${fewshot ? "seed: outlines missed objects inside a Fewshot mask via SAM3 wand.\n  * " : ""}merge: multi-class publishable layer tagging object_type.
- transform(op=...): reusable, publishable cleanup creating normal run r<k+1>:
  * op="filter" (minArea/maxArea/minScore/minCompactness/maxCompactness/inAoi). CAUTION: whenever an attribute filter drops >=15% of detections, ALWAYS inspect sheet(run=parent, pick="not_in", other=filtered) to confirm dropped items are false positives — if many are real targets, keep the parent run or loosen the filter!
  * geometry ops: regularize_buildings, rectangles, simplify, smooth, split_necks (round objects only), opening, closing, fill_holes, remove_overlaps, overture_mask.
- NEVER finish on a worse run: if delta.warning or filter_warning fires or compare-runs shows a regression, pick the better earlier run!

STEP 6 — TIGHT POLISH BUDGET (NO ENDLESS LOOPS OR OVER-EDITING!)
- Hard budget: MAX 3-4 view zooms and MAX 2-3 review-queue + batch edit rounds per session!
- Only edit a clean model run if random sheet shows >10% obvious errors or review-queue(by="large") shows clear multi-object merges — do NOT delete borderline true objects or over-edit a strong run!
- Fix merged outlines with review-queue(by="large") -> batch edit(add=[[x1,y1],[x2,y2],...], delete=[...]).
- Fix systemic errors with models/params/combine/transform, NEVER by hand-panning 20+ cells.

STEP 7 — VERIFY ONCE & FINISH
- Objects: 1 sheet(pick="random") (precision) + 1 audit(cells=6) (recall, unless cells were reviewed).
- ${fewshot ? "Regions (Fewshot/water/roads): audit-points (label ALL points 1..N) or sheet + audit.\n- " : ""}Call finish(sid, run=<best_run>, summary=..., save=<name if reusable>) and report count/area, estimates, chosen model/params, and links.
- For scale-up beyond 5 km²: publish(config=...) -> report estimated_publish_price_km2 -> calculate-cost -> wait for user confirmation -> start-processing. For project layer: save-layer -> layer-status.

Keep text between tool calls to 1 concise line. Act immediately on any user_marks feedback.`;

export const polish_results = (_fewshot: boolean): string =>
	`Polish an existing layer of objects in Mapflow Interactive (Path 2A: localized misses, merged outlines, or scattered false positives).
If instead the processing has systematic low recall, wrong scale/resolution, threshold mismatch, or cross-class confusion, escalate to Path 2B (mapflow-models -> run-mapflow-model -> combine/transform -> finish(save) -> publish).

1. Intake: add-image(processing=<id>, optional aoi/geometryId if >5 km²) -> image-status(waitSeconds=15) -> start-session -> import-layer(sid, processing=<id>, classes?) -> view(sid). Share live_url.
2. Intent: state edge cases, AOI, and stopping criteria; wait for user OK unless told to proceed.
3. Polish (keep short — max 2-3 review-queue + batch edit rounds, max 3-4 view zooms):
   - Defect triage first: review-queue(sid, by="anomalies", rawBeside=true) -> fix clear tagged defects ([merge]/[overlap]/[sliver]/[low_score]) in one batch edit(add=[[x1,y1],[x2,y2],...], delete=[...], merge=[[...]]). If done+clean, skip editing! Never split a single object.
   - Partial boundary fixes: prefer edit(reshape=[{id, op:"add"|"erase", box, include/exclude}]) over whole-object replace so intact edges outside box stay 100% untouched.
   - Localized misses: for sparse scored layers (<100), sheet(pick="borderline", at=<lower>) -> edit(copy=[...]); for dense/unscored misses, review-queue(sid, by="miss_hotspots", other?) -> batch edit(add/delete/merge) on top hotspot cells.
   - Anti-regression check before committing: inspect sheet(pick="changed", other=<before_run>) or view(diff=<before_run>, rawBeside=true) (cyan=added, dashed red=removed) and undo any regression; watch delta.warning.
4. Verify once (sheet(pick="random") + audit if cells weren't reviewed), call finish(sid, summary=...), then save-layer(sid, name=...) -> layer-status(sid, workflow=...).
5. Scaling a polished sample to a full mosaic: manual edits cannot be published directly; call derive-recipe(sid, run=<polished>) to synthesize a publishable Path 2B run from your polished exemplars, verify it, then finish(sid, run=<synth>, save="<name>") -> publish(config="<name>").`;

export const PROMPTS = {
	"find-objects": {
		name: "find-objects",
		title: "Find objects on an image",
		description:
			"Specialist-first workflow for finding and outlining objects/regions in Mapflow Interactive.",
		arguments: [
			{
				name: "task",
				description: "What to find, if known",
				required: false,
			},
		],
	},
	"polish-results": {
		name: "polish-results",
		title: "Polish a layer of objects",
		description:
			"Workflow for polishing an existing processing or vector layer via review-queue, batch edit, audit, finish, and save-layer.",
		arguments: [
			{
				name: "task",
				description: "Image, layer/processing ID, and target criteria",
				required: false,
			},
		],
	},
};
