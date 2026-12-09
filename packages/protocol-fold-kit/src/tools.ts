/**
 * Protocol tool-name sets shared by desktop / mobile folds (and mirrored by the
 * Python sink / oracle). Pure data + predicates only — not a fold implementation.
 *
 * Keep in lockstep with `apps/server/agentcore/runtime/events/sink_process.py`
 * (`MARKER_STANDIN_TOOLS`); `pnpm conformance` is the gate.
 */

/**
 * CEO self-calls whose inline-timeline slot is stood in for by a dedicated marker,
 * so they make NO `tool` step: `ask_user` → `checkpoint` (at checkpoint_required).
 *
 * `ask_user` belongs here because a blocking ask SUSPENDs without a `tool_use_end`
 * (its card marker represents it), and a rejected ask (card-shape validation) must
 * not leak a red tool-error row — the model self-corrects and re-asks.
 *
 * `delegate` used to sit here, stood in by the retired `team` marker. With the
 * collaboration graph gone there is no marker left to stand in for it, so it is an
 * ordinary tool call again (a dropped step would make a real model action invisible).
 */
export const MARKER_STANDIN_TOOLS: ReadonlySet<string> = new Set([
  "ask_user",
]);

/**
 * Whether a captain tool's timeline slot is represented by a marker, not a tool step
 * (see {@link MARKER_STANDIN_TOOLS}).
 */
export function isMarkerStandinTool(toolName: string): boolean {
  return MARKER_STANDIN_TOOLS.has(toolName);
}
