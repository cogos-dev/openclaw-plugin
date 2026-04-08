// CogOS Kernel HTTP Client
//
// Thin client for the CogOS kernel HTTP API.
// Adapted from apps/cogcode/packages/cogos-plugin/src/server.ts

import type {
  CogOSHealthResponse,
  CoherenceState,
  DebugContextView,
  DebugSnapshot,
  FoveatedContextRequest,
  FoveatedContextResponse,
  KernelCard,
  MemorySearchResult,
} from "./types.js";

const REQUEST_TIMEOUT = 5000;
const FOVEATED_TIMEOUT = 10000; // Context construction can be slower

export class CogOSClient {
  private url: string;
  private available: boolean | null = null;
  private lastCheck = 0;
  private checkInterval = 30000;

  constructor(kernelUrl: string) {
    this.url = kernelUrl;
  }

  // === Health & Detection ===

  async isAvailable(): Promise<boolean> {
    const now = Date.now();
    if (this.available !== null && now - this.lastCheck < this.checkInterval) {
      return this.available;
    }

    try {
      const res = await fetch(`${this.url}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(2000),
      });
      this.available = res.ok;
    } catch {
      this.available = false;
    }

    this.lastCheck = now;
    return this.available;
  }

  async health(): Promise<CogOSHealthResponse | null> {
    return this.get<CogOSHealthResponse>("/health");
  }

  async card(): Promise<KernelCard | null> {
    return this.get<KernelCard>("/v1/card");
  }

  // === Foveated Context (the iris endpoint) ===

  async foveatedContext(
    request: FoveatedContextRequest,
  ): Promise<FoveatedContextResponse | null> {
    return this.post<FoveatedContextResponse>(
      "/v1/context/foveated",
      request,
      FOVEATED_TIMEOUT,
    );
  }

  async debugContext(): Promise<DebugContextView | null> {
    return this.get<DebugContextView>("/v1/debug/context", FOVEATED_TIMEOUT);
  }

  async debugLast(): Promise<DebugSnapshot | null> {
    return this.get<DebugSnapshot>("/v1/debug/last", FOVEATED_TIMEOUT);
  }

  // === Memory ===

  async memorySearch(
    query: string,
    limit?: number,
  ): Promise<MemorySearchResult[]> {
    const params = new URLSearchParams({ query });
    if (limit) params.set("limit", String(limit));

    const results = await this.get<MemorySearchResult[]>(
      `/memory/search?${params}`,
    );
    return results ?? [];
  }

  async memoryRead(path: string): Promise<string | null> {
    const params = new URLSearchParams({ path });
    return this.get<string>(`/memory/read?${params}`);
  }

  // === Coherence ===

  async coherenceCheck(): Promise<CoherenceState | null> {
    return this.get<CoherenceState>("/coherence/check");
  }

  // === HTTP Helpers ===

  private async get<T>(endpoint: string, timeout = REQUEST_TIMEOUT): Promise<T | null> {
    if (!(await this.isAvailable())) return null;

    try {
      const res = await fetch(`${this.url}${endpoint}`, {
        method: "GET",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeout),
      });

      if (!res.ok) return null;

      const body = await res.json();
      // CogOS wraps some responses in { success, data }
      if (body && typeof body === "object" && "success" in body) {
        return body.success ? (body.data ?? null) : null;
      }
      return body as T;
    } catch {
      return null;
    }
  }

  private async post<T>(
    endpoint: string,
    data: unknown,
    timeout = REQUEST_TIMEOUT,
  ): Promise<T | null> {
    if (!(await this.isAvailable())) return null;

    try {
      const res = await fetch(`${this.url}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(timeout),
      });

      if (!res.ok) return null;

      const body = await res.json();
      if (body && typeof body === "object" && "success" in body) {
        return body.success ? (body.data ?? null) : null;
      }
      return body as T;
    } catch {
      return null;
    }
  }
}
