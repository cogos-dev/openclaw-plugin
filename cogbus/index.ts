// CogBus OpenClaw Plugin — Event Router
//
// Routes CogOS bus events (pings, tool invocations, agent lifecycle, errors)
// to the Discord #events channel instead of dumping them into Whirl's main
// conversational session.
//
// Config is read from the gateway's channels.cogbus section:
//   - eventsChannel: Discord channel ID for event dispatch
//   - eventTypes: glob patterns for event types to route
//   - busEndpoint: CogOS kernel SSE endpoint
//   - busId: bus to subscribe to

import type { OpenClawPluginApi, OpenClawPluginDefinition } from "openclaw/plugin-sdk";
import { CogBusMonitor } from "./src/monitor.js";
import type { CogBusPluginConfig } from "./src/types.js";
import { DEFAULT_CONFIG } from "./src/types.js";

let monitor: CogBusMonitor | null = null;

function resolveConfig(api: OpenClawPluginApi): CogBusPluginConfig {
  // Read from the gateway's channels.cogbus section
  const cogbusChannel = (api.config as Record<string, unknown>).channels as
    | Record<string, Record<string, unknown>>
    | undefined;
  const cogbusCfg = cogbusChannel?.cogbus;

  if (!cogbusCfg) {
    return { ...DEFAULT_CONFIG, enabled: false };
  }

  return {
    enabled: (cogbusCfg.enabled as boolean) ?? DEFAULT_CONFIG.enabled,
    busEndpoint: (cogbusCfg.busEndpoint as string) ?? DEFAULT_CONFIG.busEndpoint,
    busId: (cogbusCfg.busId as string) ?? DEFAULT_CONFIG.busId,
    eventsChannel: (cogbusCfg.eventsChannel as string) ?? DEFAULT_CONFIG.eventsChannel,
    eventTypes: (cogbusCfg.eventTypes as string[]) ?? DEFAULT_CONFIG.eventTypes,
    consumerIdentity:
      (cogbusCfg.consumerIdentity as string) ??
      (cogbusCfg.identity as string) ??
      DEFAULT_CONFIG.consumerIdentity,
  };
}

const cogbusPlugin: OpenClawPluginDefinition = {
  id: "cogbus",
  name: "CogBus",
  description: "Routes CogOS bus events to Discord #events channel",
  version: "0.1.0",

  async register(api: OpenClawPluginApi) {
    const cfg = resolveConfig(api);

    if (!cfg.enabled) {
      api.logger.info("cogbus: plugin disabled");
      return;
    }

    if (!cfg.eventsChannel) {
      api.logger.warn(
        "cogbus: no eventsChannel configured — bus events will not be routed to Discord. " +
          "Set channels.cogbus.eventsChannel in gateway config.",
      );
      return;
    }

    if (!cfg.busId) {
      api.logger.warn("cogbus: no busId configured — cannot subscribe to bus events");
      return;
    }

    api.logger.info(
      `cogbus: registering event router (bus=${cfg.busId}, events→${cfg.eventsChannel})`,
    );

    // Register the SSE monitor as a background service
    api.registerService({
      id: "cogbus-event-router",
      async start(svcCtx) {
        monitor = new CogBusMonitor(cfg, api.runtime, svcCtx.logger);
        await monitor.start();
      },
      stop(svcCtx) {
        if (monitor) {
          monitor.stop();
          monitor = null;
        }
        svcCtx.logger.info("cogbus: event router stopped");
      },
    });

    // Register a command to check event router status
    api.registerCommand({
      name: "bus",
      description: "Show CogBus event router status",
      requireAuth: false,
      handler: () => {
        const status = monitor ? "running" : "stopped";
        return {
          text:
            `**CogBus Event Router** — ${status}\n` +
            `Bus: \`${cfg.busId}\`\n` +
            `Consumer: \`${cfg.consumerIdentity}\`\n` +
            `Events Channel: \`${cfg.eventsChannel}\`\n` +
            `Event Patterns: ${cfg.eventTypes.join(", ")}`,
        };
      },
    });

    api.logger.info("cogbus: plugin registered (service + command)");
  },
};

export default cogbusPlugin;
