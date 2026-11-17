/**
 * Permissions of the analytics plugin. Its screen and routes are read with the core action `content.read` and managed
 * with `settings.update`; its MCP tools (AN6) are gated by its own read action, since a tool safe for the AI needs an
 * action the plugin grants to `ai` (SHADE decision 0050). Their handlers check `content.read` as the screen does.
 *
 * Each action with its classes (decision 0050 point 4): none.
 */
export const ANALYTICS_ACTIONS = {
  /** Read the counts through the AI's tools (AN6): summary, goals, page paths. Counts only, nothing about a person. */
  'analytics.read': []
} as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'analytics.read': true
  }
}
