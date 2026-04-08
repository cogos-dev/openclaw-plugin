// CogOS OpenClaw Plugin — Type Definitions
//
// Core types for iris signals, foveated context, and CogOS integration.

// === IRIS SIGNALS (ACP-aligned field names) ===

/** Iris signals observed from the agent's context window state */
export interface IrisSignals {
  /** Total context window capacity in tokens (ACP: size) */
  size: number;
  /** Tokens currently consumed in context (ACP: used) */
  used: number;
  /** Available tokens: size - used */
  available: number;
  /** Pressure ratio: used / size (0.0 - 1.0) */
  pressure: number;
  /** Current turn number in the session */
  turnNumber: number;
  /** Number of compactions observed this session */
  compactionCount: number;
}

// === FOVEATED CONTEXT ===

/** Request to CogOS for foveated context rendering */
export interface FoveatedContextRequest {
  /** User prompt (for anchor/goal extraction) */
  prompt: string;
  /** Iris signals from the agent's context window */
  iris: {
    size: number;
    used: number;
  };
  /** TAA profile to use */
  profile: string;
  /** Session ID for temporal context */
  session_id?: string;
  /** Sender identity for cross-surface awareness */
  user_id?: string;
}

export interface FoveatedContextBlockSource {
  uri: string;
  title?: string;
  path?: string;
  salience?: number;
  reason?: string;
  summary?: string;
}

export interface FoveatedContextBlock {
  tier: string;
  name: string;
  hash: string;
  tokens: number;
  stability: number;
  preview?: string;
  sources?: FoveatedContextBlockSource[];
}

/** Response from CogOS with foveated context */
export interface FoveatedContextResponse {
  /** Rendered context string (variable resolution) */
  context: string;
  /** Total tokens in rendered context */
  tokens: number;
  /** Extracted foveal center */
  anchor: string;
  /** Extracted goal */
  goal: string;
  /** Workspace coherence score */
  coherence_score: number;
  /** Per-tier token breakdown */
  tier_breakdown: {
    tier1?: number;
    tier2?: number;
    tier3?: number;
    tier4?: number;
  };
  /** Effective budget used (iris-adjusted) */
  effective_budget: number;
  /** Iris pressure at time of rendering */
  iris_pressure: number;
  /** Structured metadata for each injected block */
  blocks: FoveatedContextBlock[];
}

export interface DebugZoneItem {
  id?: string;
  title?: string;
  role?: string;
  tokens: number;
  salience?: number;
  recency?: number;
  relevance?: number;
  reason?: string;
  preview: string;
}

export interface DebugZone {
  zone: string;
  tokens: number;
  content_preview?: string;
  items?: DebugZoneItem[];
}

export interface DebugBudget {
  total: number;
  output_reserve: number;
  used: number;
  remaining: number;
}

export interface DebugContextView {
  zones: DebugZone[];
  budget: DebugBudget;
}

export interface DebugClientInfo {
  messages_count: number;
  has_system_prompt: boolean;
  model_requested: string;
  query_extracted: string;
}

export interface DebugEngineInfo {
  nucleus_tokens: number;
  client_system_tokens: number;
  cogdocs_scored?: number;
  cogdocs_injected: number;
  cogdocs_injected_paths: string[];
  conversation_turns_in: number;
  conversation_turns_kept: number;
  current_message_tokens: number;
  total_tokens: number;
  budget?: number;
  output_reserve: number;
  flex_budget_used?: number;
}

export interface DebugProviderInfo {
  selected: string;
  model: string;
  response_tokens: number;
  latency_ms: number;
}

export interface DebugSnapshot {
  timestamp: string;
  client: DebugClientInfo;
  engine: DebugEngineInfo;
  provider: DebugProviderInfo;
  context: DebugContextView;
}

// === COGOS CLIENT ===

export interface CogOSHealthResponse {
  status: string;
  version?: string;
  uptime?: number;
  requests?: number;
}

export interface MemorySearchResult {
  path: string;
  title?: string;
  type?: string;
  relevance?: number;
  snippet?: string;
}

export interface CoherenceState {
  status: "coherent" | "drifted" | "unknown";
  canonical_hash?: string;
  current_hash?: string;
  drift_files?: string[];
}

export interface KernelCard {
  schemaVersion: string;
  name: string;
  humanReadableId: string;
  description: string;
  url: string;
  defaultModel: string;
  models: Array<{
    id: string;
    name: string;
    provider?: string;
    limits?: {
      context: number;
      output: number;
    };
  }>;
  capabilities: {
    streaming: boolean;
    taaAware: boolean;
    memoryIntegration: boolean;
    modelRouting: boolean;
    ucpHeaders: boolean;
  };
}

// === CONFIG ===

export interface CogOSPluginConfig {
  /** Whether the plugin is enabled */
  enabled: boolean;
  /** CogOS kernel URL */
  kernelUrl: string;
  /** TAA profile to use for context construction */
  taaProfile: string;
  /** Default context window if model doesn't specify */
  defaultContextWindow: number;
  /** Estimated tokens per message for iris tracking */
  tokensPerMessageEstimate: number;
}

export const DEFAULT_CONFIG: CogOSPluginConfig = {
  enabled: true,
  kernelUrl: "http://localhost:6931",
  taaProfile: "openclaw",
  defaultContextWindow: 200_000,
  tokensPerMessageEstimate: 250,
};
