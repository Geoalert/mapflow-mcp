# Interactive routing scenarios

These four manual scenario suites cover the 3-path routing & escalation tree for the joint Mapflow + Mapflow Interactive MCP server:

- `scenarios/10-path1-routing.yaml`: **Path 1 — Standard Processing** (default for known classes such as buildings, roads, and trees: `list-models` -> `calculate-cost` -> user confirmation; never opens an interactive session first).
- `scenarios/20-path2a-polish.yaml`: **Path 2A — Polish** (localized misses, merged outlines, or scattered false positives on an existing MyImagery processing: `add-image(processing=...)` -> `import-layer` -> `review-queue` -> `finish` -> `save-layer`).
- `scenarios/30-path2b-refit-compose.yaml`: **Path 2B — Re-fit & Compose** (systematic resolution, threshold, or cross-class failures: representative `<= 5 km²` session -> `mapflow-models` -> `run-mapflow-model` + `combine` -> verify -> `finish` -> `publish` reporting `cr/km²` -> `calculate-cost` -> confirmation -> `start-processing`).
- `scenarios/40-path3-interactive-direct.yaml`: **Path 3 — Interactive Direct** (unseen/custom classes using `find-objects`, SAM3/Fewshots, and optional specialist masks without unrequested publishing or paid launches).

## Schema & Validation

Scenarios follow the `scenarios.py` YAML schema (`class`, `doors`, `manual`, `writes`, `scenarios[]` with `id`, `title`, `needs`, `turns[].prompt`, `tools.{must,must_not,order,max}`, `checks[]`, `judge[]`) and use placeholder fixture references (`{{fx.*}}`) with no live account data or internal hosts.

`bun test` parses every file under `evals/scenarios/*.yaml`, checks its structure and referenced joint MCP tool names, and scans `evals/` for internal hostnames. Live agent runs are never executed during `bun test`.
