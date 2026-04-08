// CogBus Plugin — Type Definitions

/** Plugin config resolved from OpenClaw gateway config channels.cogbus section */
export interface CogBusPluginConfig {
  /** SSE endpoint for the CogOS kernel bus */
  busEndpoint: string;
  /** Bus ID to subscribe to */
  busId: string;
  /** Discord channel ID for event dispatch */
  eventsChannel: string;
  /** Event type patterns to route to #events (glob-style) */
  eventTypes: string[];
  /** Plugin enabled state */
  enabled: boolean;
  /**
   * Stable consumer identity for cursor-based consumption (ADR-061).
   * Format: "agentId@workspace" (e.g. "whirl@openclaw-workspace").
   * The kernel tracks the consumption cursor server-side under this identity.
   */
  consumerIdentity: string;
}

export const DEFAULT_CONFIG: CogBusPluginConfig = {
  busEndpoint: "http://localhost:6931",
  busId: "",
  eventsChannel: "",
  eventTypes: [
    "system.*",
    "agent.event.*",
    "agent.capabilities",
    "tool.invoke",
    "tool.result",
    "chat.error",
  ],
  enabled: true,
  consumerIdentity: "openclaw@cogbus",
};

/** A bus event received from the SSE stream */
export interface BusEvent {
  seq: number;
  type: string;
  from: string;
  ts: string;
  payload: Record<string, unknown>;
}

/** SSE envelope from the kernel */
export interface SSEEnvelope {
  id?: string;
  event?: string;
  data?: BusEvent;
}
