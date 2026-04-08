// CogOS OpenClaw Plugin — Foveated Context Engine
//
// Replaces the hardcoded CogOS provider integration in extra-params.ts
// with a proper plugin that carries iris signals for variable-resolution
// context rendering.
//
// Two signals drive foveated rendering:
// - Foveal center (WHERE): CogOS infers from anchor+goal extraction
// - Iris width (HOW MUCH): Observed here from remaining context capacity
//
// See: .cog/mem/semantic/insights/elastic-context-negotiation.cog.md

import type { OpenClawPluginApi, OpenClawPluginDefinition } from "openclaw/plugin-sdk";
import { Type } from "@sinclair/typebox";
import { CogOSClient } from "./client.js";
import { IrisTracker } from "./iris.js";
import type { CogOSPluginConfig, KernelCard } from "./types.js";
import { DEFAULT_CONFIG } from "./types.js";

// === STATE ===

// Per-session iris trackers
const irisTrackers = new Map<string, IrisTracker>();

// Kernel card cache
let kernelCardCache: KernelCard | null = null;
let kernelCardCacheTime = 0;
const KERNEL_CARD_TTL = 60_000;

// === HELPERS ===

function getOrCreateTracker(
  sessionKey: string,
  contextWindow: number,
  tokensPerMessage: number,
): IrisTracker {
  let tracker = irisTrackers.get(sessionKey);
  if (!tracker) {
    tracker = new IrisTracker(contextWindow, tokensPerMessage);
    irisTrackers.set(sessionKey, tracker);
  }
  return tracker;
}

function resolveConfig(pluginConfig?: Record<string, unknown>): CogOSPluginConfig {
  if (!pluginConfig) return { ...DEFAULT_CONFIG };
  return {
    enabled: (pluginConfig.enabled as boolean) ?? DEFAULT_CONFIG.enabled,
    kernelUrl: (pluginConfig.kernelUrl as string) ?? DEFAULT_CONFIG.kernelUrl,
    taaProfile: (pluginConfig.taaProfile as string) ?? DEFAULT_CONFIG.taaProfile,
    defaultContextWindow:
      (pluginConfig.defaultContextWindow as number) ?? DEFAULT_CONFIG.defaultContextWindow,
    tokensPerMessageEstimate:
      (pluginConfig.tokensPerMessageEstimate as number) ??
      DEFAULT_CONFIG.tokensPerMessageEstimate,
  };
}

async function fetchKernelCard(client: CogOSClient): Promise<KernelCard | null> {
  const now = Date.now();
  if (kernelCardCache && now - kernelCardCacheTime < KERNEL_CARD_TTL) {
    return kernelCardCache;
  }
  kernelCardCache = await client.card();
  kernelCardCacheTime = now;
  return kernelCardCache;
}

/**
 * Resolve context window size from kernel card models.
 * Falls back to plugin config default.
 */
function resolveContextWindow(card: KernelCard | null, cfg: CogOSPluginConfig): number {
  if (card?.models?.length) {
    // Use the first model's context limit, or the default
    const firstModel = card.models[0];
    if (firstModel.limits?.context) {
      return firstModel.limits.context;
    }
  }
  return cfg.defaultContextWindow;
}

// === PLUGIN ===

const cogosPlugin: OpenClawPluginDefinition = {
  id: "cogos",
  name: "CogOS",
  description: "Foveated context engine — iris-driven variable-resolution context injection",
  version: "0.1.0",

  async register(api: OpenClawPluginApi) {
    const cfg = resolveConfig(api.pluginConfig);

    if (!cfg.enabled) {
      api.logger.info("cogos: plugin disabled by config");
      return;
    }

    const client = new CogOSClient(cfg.kernelUrl);
    api.logger.info(`cogos: registering plugin (kernel: ${cfg.kernelUrl})`);

    // ==================================================================
    // Provider Registration
    // ==================================================================
    // Replaces the hardcoded `if (provider === "cogos")` in extra-params.ts.
    // CogOS kernel exposes an OpenAI-compatible /v1/chat/completions endpoint
    // so it works as a standard provider — but now with iris signals flowing
    // through the plugin's hooks instead of static UCP headers.

    api.registerProvider({
      id: "cogos",
      label: "CogOS",
      aliases: ["cog"],
      models: {
        baseUrl: cfg.kernelUrl,
        format: "openai",
      },
      auth: [
        {
          id: "local",
          label: "Local kernel",
          hint: "CogOS kernel running at localhost:5100",
          kind: "custom",
          run: async () => {
            // Verify kernel is reachable
            const available = await client.isAvailable();
            if (!available) {
              throw new Error(
                `CogOS kernel not reachable at ${cfg.kernelUrl}. ` +
                  "Start it with: ./scripts/cog serve",
              );
            }

            const card = await fetchKernelCard(client);
            const defaultModel = card?.defaultModel ?? "cogos/auto";

            return {
              profiles: [
                {
                  profileId: "default",
                  credential: { type: "api_key", value: "local" },
                },
              ],
              defaultModel,
              notes: [
                `Connected to CogOS kernel at ${cfg.kernelUrl}`,
                card ? `Models: ${card.models.map((m) => m.id).join(", ")}` : "",
              ].filter(Boolean),
            };
          },
        },
      ],
    });

    // ==================================================================
    // Tools
    // ==================================================================

    api.registerTool(
      {
        name: "cogos_memory_search",
        label: "CogOS Memory Search",
        description:
          "Search the CogOS workspace memory (semantic, episodic, procedural). " +
          "Use when you need context about the workspace, past sessions, or domain knowledge.",
        parameters: Type.Object({
          query: Type.String({ description: "Search query" }),
          limit: Type.Optional(
            Type.Number({ description: "Max results (default: 5)" }),
          ),
        }),
        async execute(_toolCallId, params) {
          const { query, limit = 5 } = params as {
            query: string;
            limit?: number;
          };

          const results = await client.memorySearch(query, limit);

          if (results.length === 0) {
            return {
              content: [{ type: "text", text: "No matching memories found." }],
              details: { count: 0 },
            };
          }

          const text = results
            .map(
              (r, i) =>
                `${i + 1}. [${r.type ?? "doc"}] ${r.path}${r.snippet ? `: ${r.snippet}` : ""}`,
            )
            .join("\n");

          return {
            content: [
              {
                type: "text",
                text: `Found ${results.length} results:\n\n${text}`,
              },
            ],
            details: { count: results.length, results },
          };
        },
      },
      { name: "cogos_memory_search" },
    );

    api.registerTool(
      {
        name: "cogos_memory_read",
        label: "CogOS Memory Read",
        description:
          "Read a specific memory document by path. " +
          "Use after searching to read full content of a result.",
        parameters: Type.Object({
          path: Type.String({
            description: "Memory path (e.g., semantic/insights/topic.md)",
          }),
        }),
        async execute(_toolCallId, params) {
          const { path } = params as { path: string };

          const content = await client.memoryRead(path);

          if (!content) {
            return {
              content: [
                { type: "text", text: `Memory not found: ${path}` },
              ],
              details: { found: false },
            };
          }

          // Truncate very large documents
          const maxLen = 8000;
          const truncated =
            content.length > maxLen
              ? content.slice(0, maxLen) + "\n...[truncated]"
              : content;

          return {
            content: [{ type: "text", text: truncated }],
            details: { found: true, path, length: content.length },
          };
        },
      },
      { name: "cogos_memory_read" },
    );

    api.registerTool(
      {
        name: "cogos_coherence_check",
        label: "CogOS Coherence Check",
        description:
          "Check workspace coherence — detects drift between canonical and current state.",
        parameters: Type.Object({}),
        async execute() {
          const state = await client.coherenceCheck();

          if (!state) {
            return {
              content: [
                {
                  type: "text",
                  text: "Could not check coherence (kernel unavailable).",
                },
              ],
              details: { available: false },
            };
          }

          const lines = [`Status: ${state.status}`];
          if (state.drift_files?.length) {
            lines.push(
              `Drifted files (${state.drift_files.length}):`,
              ...state.drift_files.map((f) => `  - ${f}`),
            );
          }

          return {
            content: [{ type: "text", text: lines.join("\n") }],
            details: state,
          };
        },
      },
      { name: "cogos_coherence_check" },
    );

    // ==================================================================
    // Lifecycle Hooks — Iris Signal Flow
    // ==================================================================

    // --- before_agent_start: Inject foveated context ---
    // This is the core iris → foveation loop:
    // 1. Read iris state (how wide is the context aperture?)
    // 2. Send to CogOS with the prompt (what's the foveal center?)
    // 3. CogOS renders context at variable resolution
    // 4. Return as prependContext for injection
    api.on(
      "before_agent_start",
      async (event, ctx) => {
        if (!event.prompt || event.prompt.length < 5) return;

        const available = await client.isAvailable();
        if (!available) return;

        const sessionKey = ctx.sessionKey ?? "default";

        try {
          // Resolve context window from kernel card
          const card = await fetchKernelCard(client);
          const contextWindow = resolveContextWindow(card, cfg);

          // Get or create iris tracker for this session
          const tracker = getOrCreateTracker(
            sessionKey,
            contextWindow,
            cfg.tokensPerMessageEstimate,
          );

          // Update iris from message history
          if (event.messages) {
            tracker.updateFromMessages(event.messages);
          }

          const iris = tracker.getSignals();

          api.logger.info(
            `cogos: iris — pressure=${(iris.pressure * 100).toFixed(1)}% ` +
              `used=${iris.used} available=${iris.available} ` +
              `turn=${iris.turnNumber} compactions=${iris.compactionCount}`,
          );

          // Derive TAA profile from agent ID — each agent gets its own
          // attentional structure. The kernel falls back to "openclaw" → "default"
          // if no agent-specific profile exists.
          const profile = ctx.agentId ?? cfg.taaProfile;

          // Request foveated context from CogOS kernel
          const response = await client.foveatedContext({
            prompt: event.prompt,
            iris: {
              size: iris.size,
              used: iris.used,
            },
            profile,
            session_id: sessionKey,
            user_id: ctx.agentId,
          });

          if (!response?.context) {
            api.logger.warn("cogos: foveated context returned empty");
            return;
          }

          api.logger.info(
            `cogos: foveated context — ` +
              `tokens=${response.tokens} budget=${response.effective_budget} ` +
              `anchor="${response.anchor}" pressure=${(response.iris_pressure * 100).toFixed(1)}%`,
          );

          return { prependContext: response.context };
        } catch (err) {
          api.logger.warn(`cogos: foveated context failed: ${String(err)}`);
        }
      },
      { priority: 10 }, // Run before memory plugins (lower = earlier)
    );

    // --- before_compaction: Record pressure before compaction ---
    api.on("before_compaction", (event, ctx) => {
      const sessionKey = ctx.sessionKey ?? "default";
      const tracker = irisTrackers.get(sessionKey);
      if (tracker && event.tokenCount) {
        tracker.recordCompaction(event.tokenCount, 0);
        api.logger.info(
          `cogos: pre-compaction pressure — tokens=${event.tokenCount} messages=${event.messageCount}`,
        );
      }
    });

    // --- after_compaction: Iris opens wider after compaction ---
    api.on("after_compaction", (event, ctx) => {
      const sessionKey = ctx.sessionKey ?? "default";
      const tracker = irisTrackers.get(sessionKey);
      if (tracker && event.tokenCount) {
        tracker.recordCompaction(0, event.tokenCount);
        const iris = tracker.getSignals();
        api.logger.info(
          `cogos: post-compaction iris — ` +
            `pressure=${(iris.pressure * 100).toFixed(1)}% ` +
            `compactions=${iris.compactionCount}`,
        );
      }
    });

    // --- agent_end: Cleanup session tracker ---
    api.on("agent_end", (_event, ctx) => {
      const sessionKey = ctx.sessionKey ?? "default";
      const tracker = irisTrackers.get(sessionKey);
      if (tracker) {
        const iris = tracker.getSignals();
        api.logger.info(
          `cogos: session end — ` +
            `turns=${iris.turnNumber} compactions=${iris.compactionCount} ` +
            `final_pressure=${(iris.pressure * 100).toFixed(1)}%`,
        );
      }
      // Don't delete tracker immediately — session may resume
      // Clean up stale trackers periodically instead
    });

    // ==================================================================
    // Service — Kernel Health Monitoring
    // ==================================================================

    api.registerService({
      id: "cogos-health",
      async start(svcCtx) {
        svcCtx.logger.info("cogos: health monitor starting");

        const available = await client.isAvailable();
        if (available) {
          const health = await client.health();
          svcCtx.logger.info(
            `cogos: kernel healthy — ` +
              `version=${health?.version ?? "unknown"} ` +
              `uptime=${health?.uptime ?? "?"}s`,
          );
        } else {
          svcCtx.logger.warn(
            `cogos: kernel not available at ${cfg.kernelUrl}`,
          );
        }
      },
      stop(svcCtx) {
        // Clean up stale iris trackers on shutdown
        const staleCount = irisTrackers.size;
        irisTrackers.clear();
        svcCtx.logger.info(
          `cogos: health monitor stopped (cleaned ${staleCount} iris trackers)`,
        );
      },
    });

    // ==================================================================
    // Commands
    // ==================================================================

    api.registerCommand({
      name: "iris",
      description: "Show current iris (context window pressure) state",
      requireAuth: false,
      handler: (_cmdCtx) => {
        const entries: string[] = [];

        if (irisTrackers.size === 0) {
          return { text: "No active iris trackers." };
        }

        for (const [sessionKey, tracker] of irisTrackers) {
          const iris = tracker.getSignals();
          entries.push(
            `**${sessionKey.slice(0, 12)}...** — ` +
              `pressure: ${(iris.pressure * 100).toFixed(1)}% | ` +
              `used: ${iris.used}/${iris.size} | ` +
              `turns: ${iris.turnNumber} | ` +
              `compactions: ${iris.compactionCount}`,
          );
        }

        return { text: entries.join("\n") };
      },
    });

    api.logger.info("cogos: plugin registered (provider + tools + hooks + service)");
  },
};

export default cogosPlugin;
