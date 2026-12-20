import type { DataSourceMode, McpTraceEvent } from "@swiggy-trueprice/shared";
import { randomUUID } from "crypto";

export class McpTraceCollector {
  private readonly events: McpTraceEvent[] = [];

  record(params: {
    server: McpTraceEvent["server"];
    toolName: string;
    mode: DataSourceMode;
    durationMs: number;
    status: McpTraceEvent["status"];
    summary: string;
    argsPreview: Record<string, unknown>;
    resultPreview?: Record<string, unknown>;
  }): McpTraceEvent {
    const event: McpTraceEvent = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...params
    };
    this.events.push(event);
    return event;
  }

  async traceAsync<T>(
    meta: {
      server: McpTraceEvent["server"];
      toolName: string;
      mode: DataSourceMode;
      argsPreview: Record<string, unknown>;
    },
    fn: () => Promise<{ result: T; summary: string; resultPreview?: Record<string, unknown>; status?: McpTraceEvent["status"] }>
  ): Promise<T> {
    const start = performance.now();
    try {
      const { result, summary, resultPreview, status = "OK" } = await fn();
      const durationMs = Math.max(1, Math.round(performance.now() - start));
      this.record({
        ...meta,
        durationMs,
        status,
        summary,
        resultPreview
      });
      return result;
    } catch (error) {
      const durationMs = Math.max(1, Math.round(performance.now() - start));
      this.record({
        ...meta,
        durationMs,
        status: "ERROR",
        summary: error instanceof Error ? error.message : String(error),
        resultPreview: { error: error instanceof Error ? error.message : String(error) }
      });
      throw error;
    }
  }

  getEvents(): McpTraceEvent[] {
    return [...this.events];
  }
}
