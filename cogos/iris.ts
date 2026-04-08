// CogOS Iris Tracker
//
// Per-session tracking of the agent's context window state.
// The iris width (available tokens) determines the foveal aperture
// for CogOS's variable-resolution context rendering.

import type { IrisSignals } from "./types.js";

/**
 * Tracks context window pressure for a single agent session.
 *
 * Two signals drive foveated rendering:
 * - Foveal center (WHERE): CogOS infers from anchor+goal extraction
 * - Iris width (HOW MUCH): Observed here from remaining context capacity
 *
 * The iris narrows naturally as the conversation progresses:
 * - Wide iris (early turns, low pressure) → generous context at full resolution
 * - Narrow iris (late turns, high pressure) → tight context, only peak signals survive
 */
export class IrisTracker {
  private contextWindow: number;
  private estimatedUsed = 0;
  private turnNumber = 0;
  private compactionCount = 0;
  private tokensPerMessage: number;

  constructor(contextWindow: number, tokensPerMessage = 250) {
    this.contextWindow = contextWindow;
    this.tokensPerMessage = tokensPerMessage;
  }

  /**
   * Update iris state from the current message history.
   * Called before each agent turn.
   */
  updateFromMessages(messages: unknown[]): void {
    this.turnNumber++;
    // Rough estimate: each message ~250 tokens on average
    // This is the proxy iris until real token counts flow through
    this.estimatedUsed = messages.length * this.tokensPerMessage;
  }

  /**
   * Update with actual token usage from the model response.
   * More precise than message count estimation.
   */
  updateFromUsage(inputTokens: number): void {
    this.estimatedUsed = inputTokens;
  }

  /**
   * Record a compaction event.
   * Compaction resets used tokens — the iris opens wider.
   */
  recordCompaction(tokensBefore: number, tokensAfter: number): void {
    this.compactionCount++;
    if (tokensAfter > 0) {
      this.estimatedUsed = tokensAfter;
    } else if (tokensBefore > 0) {
      // Before compaction: note the pressure that triggered it
      this.estimatedUsed = tokensBefore;
    }
  }

  /**
   * Get the current iris signals for CogOS.
   * These flow to the /v1/context/foveated endpoint.
   */
  getSignals(): IrisSignals {
    const available = Math.max(0, this.contextWindow - this.estimatedUsed);
    return {
      size: this.contextWindow,
      used: this.estimatedUsed,
      available,
      pressure: this.contextWindow > 0 ? this.estimatedUsed / this.contextWindow : 0,
      turnNumber: this.turnNumber,
      compactionCount: this.compactionCount,
    };
  }

  /**
   * Update the context window size (e.g., if model changes mid-session).
   */
  setContextWindow(size: number): void {
    this.contextWindow = size;
  }
}
