# Garapan Agent Mesh

Open Agentic Web (MVP Profile 0.3) site: a coordinator/screener/evaluator agent
mesh that vets opportunities (hackathons, bounties, testnets, grants) with
hard-flag screening, a radar score that never overrides a hard flag,
anti-injection handling of pasted content, deny-by-default private context,
and hash-bound human approval before any irreversible action.

- Manifest: `agent-manifest.json`
- Network: `garapan_agent_mesh.network.json` (front agent `garapan_coordinator`)
- Runtime: `runtime/runtime.js` (browser, BYOK OpenAI-compatible router)
- Actions: `site-actions.js` (deterministic, no network)

Redeploy: push to `main`; GitHub Pages serves the repo root.
