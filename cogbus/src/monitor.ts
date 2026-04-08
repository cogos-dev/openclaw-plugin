// CogBus Monitor — SSE event stream listener and Discord dispatcher
//
// Connects to the CogOS kernel's SSE event stream and routes matching
// bus events to the Discord #events channel. This replaces the default
// behavior where all bus events land in Whirl's main conversational session.
//
// Only "ambient" bus events (pings, status, echo-loop, tool.invoke,
// tool.result, system events) go to #events. Messages that explicitly
// target a specific session or agent bypass this routing.

import type { PluginRuntime } from "openclaw/plugin-sdk";
import type { BusEvent, CogBusPluginConfig, SSEEnvelope } from "./types.js";

// Event types that should NEVER be routed to #events — they belong
// in the conversational session that originated them.
const SESSION_BOUND_TYPES = new Set([
  "chat.request",
  "chat.response",
  "chat.reset",
  "message",
]);

/**
 * Match an event type against a glob-style pattern.
 * Supports: exact match, "*" (match all), "prefix.*" (prefix + one segment).
 */
function matchEventPattern(pattern: string, eventType: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.includes("*")) return pattern === eventType;

  // Convert glob to regex: "system.*" → /^system\.[^.]+$/
  const regexStr = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&") // escape regex chars except *
    .replace(/\\\./g, "\\.") // keep dots escaped
    .replace(/\*/g, "[^.]+"); // * matches one segment
  try {
    return new RegExp(`^${regexStr}$`).test(eventType);
  } catch {
    return pattern === eventType;
  }
}

/**
 * Check if a bus event should be routed to #events.
 * Returns false for session-bound events and events not matching the configured patterns.
 */
function shouldRouteToEvents(evt: BusEvent, patterns: string[]): boolean {
  // Never route session-bound events
  if (SESSION_BOUND_TYPES.has(evt.type)) return false;

  // Channel messages (e.g. "discord.message") stay in their session
  if (evt.type.endsWith(".message") && evt.type !== "message") return false;

  // Check if the event matches any configured pattern
  return patterns.some((p) => matchEventPattern(p, evt.type));
}

/**
 * Format a bus event as a Discord-friendly message for #events.
 */
function formatEventMessage(evt: BusEvent): string {
  const ts = new Date(evt.ts).toLocaleTimeString("en-US", { hour12: false });
  const from = evt.from || "kernel";

  // Compact formatting for different event types
  switch (evt.type) {
    case "tool.invoke": {
      const tool = (evt.payload.tool as string) ?? "?";
      const caller = (evt.payload.callerAgent as string) ?? from;
      const reqId = ((evt.payload.requestId as string) ?? "").slice(0, 8);
      return `\`${ts}\` **tool.invoke** \`${tool}\` by \`${caller}\` (${reqId})`;
    }
    case "tool.result": {
      const tool = (evt.payload.tool as string) ?? "?";
      const dispatch = (evt.payload.dispatch as string) ?? "?";
      const dur = evt.payload.durationMs ?? "?";
      const err = evt.payload.error as string | undefined;
      const status = err ? `err: ${err.slice(0, 80)}` : `ok (${dispatch})`;
      return `\`${ts}\` **tool.result** \`${tool}\` ${status} [${dur}ms]`;
    }
    case "chat.error": {
      const err = (evt.payload.error as string) ?? "unknown";
      return `\`${ts}\` **chat.error** from \`${from}\`: ${err.slice(0, 200)}`;
    }
    default: {
      // Generic format for system events, agent events, etc.
      const summary = Object.keys(evt.payload).slice(0, 4).join(", ");
      return `\`${ts}\` **${evt.type}** from \`${from}\`${summary ? ` {${summary}}` : ""}`;
    }
  }
}

export type MonitorLogger = {
  info: (message: string) => void;
  warn: (message: string) => void;
  error?: (message: string) => void;
  debug?: (message: string) => void;
};

export class CogBusMonitor {
  private cfg: CogBusPluginConfig;
  private runtime: PluginRuntime;
  private logger: MonitorLogger;
  private abortController: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 2000;
  private maxReconnectDelay = 30000;

  constructor(cfg: CogBusPluginConfig, runtime: PluginRuntime, logger: MonitorLogger) {
    this.cfg = cfg;
    this.runtime = runtime;
    this.logger = logger;
  }

  async start(): Promise<void> {
    if (this.abortController) return;
    this.abortController = new AbortController();
    this.logger.info(
      `cogbus: starting SSE monitor (bus=${this.cfg.busId}, events→${this.cfg.eventsChannel})`,
    );
    this.connectWithRetry();
  }

  stop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.logger.info("cogbus: SSE monitor stopped");
  }

  private async connectWithRetry(): Promise<void> {
    if (!this.abortController || this.abortController.signal.aborted) return;

    try {
      await this.connectSSE();
      // If we get here, the stream ended cleanly — reconnect
      this.reconnectDelay = 2000;
    } catch (err) {
      if (this.abortController?.signal.aborted) return;
      this.logger.warn(`cogbus: SSE connection failed: ${String(err)}`);
    }

    // Schedule reconnect
    if (this.abortController && !this.abortController.signal.aborted) {
      this.logger.info(`cogbus: reconnecting in ${this.reconnectDelay / 1000}s`);
      this.reconnectTimer = setTimeout(() => {
        this.connectWithRetry();
      }, this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, this.maxReconnectDelay);
    }
  }

  private async connectSSE(): Promise<void> {
    // ADR-061: pass consumer identity so the kernel tracks our cursor server-side.
    // On reconnect the kernel replays from the last ACK'd position automatically.
    const url =
      `${this.cfg.busEndpoint}/v1/events/stream` +
      `?bus_id=${this.cfg.busId}` +
      `&consumer=${encodeURIComponent(this.cfg.consumerIdentity)}`;

    const response = await fetch(url, {
      headers: {
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      signal: this.abortController?.signal,
    });

    if (!response.ok) {
      throw new Error(`SSE endpoint returned ${response.status}`);
    }

    if (!response.body) {
      throw new Error("SSE response has no body");
    }

    this.logger.info(`cogbus: SSE connected to ${url}`);
    this.reconnectDelay = 2000; // Reset on successful connect

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Process complete SSE lines
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? ""; // Keep incomplete line in buffer

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const data = line.slice(6);
            try {
              const envelope = JSON.parse(data) as SSEEnvelope;
              if (envelope.data) {
                await this.handleEvent(envelope.data);
              }
            } catch {
              // Skip malformed SSE lines
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  /**
   * ACK an event after successful processing (ADR-061).
   * Advances the server-side cursor for this consumer so the event
   * is not re-delivered on reconnect. Fire-and-forget — failures are
   * non-fatal; the event will simply be replayed next time.
   */
  private ackEvent(seq: number): void {
    fetch(`${this.cfg.busEndpoint}/v1/bus/${this.cfg.busId}/ack`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        consumer_id: this.cfg.consumerIdentity,
        seq,
      }),
    }).catch((err) => {
      this.logger.warn(`cogbus: ACK failed for seq=${seq}: ${String(err)}`);
    });
  }

  private async handleEvent(evt: BusEvent): Promise<void> {
    if (!shouldRouteToEvents(evt, this.cfg.eventTypes)) {
      // ACK even if we skip the event — we've "seen" it and don't want
      // it replayed on reconnect.
      this.ackEvent(evt.seq);
      return;
    }

    const message = formatEventMessage(evt);

    try {
      await this.runtime.channel.discord.sendMessageDiscord(this.cfg.eventsChannel, message, {
        verbose: false,
      });
      this.logger.debug?.(`cogbus: dispatched ${evt.type} to #events`);
    } catch (err) {
      this.logger.warn(`cogbus: failed to dispatch ${evt.type} to #events: ${String(err)}`);
      // Do NOT ack on dispatch failure — the event will be re-delivered on
      // reconnect so we get another chance to route it.
      return;
    }

    // ACK after successful dispatch
    this.ackEvent(evt.seq);
  }
}
