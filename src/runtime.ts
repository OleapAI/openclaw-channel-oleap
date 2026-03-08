import type { PluginRuntime } from "openclaw/plugin-sdk";

let runtime: PluginRuntime | null = null;

export function setOleapRuntime(next: PluginRuntime): void {
  runtime = next;
}

export function getOleapRuntime(): PluginRuntime {
  if (!runtime) {
    throw new Error("Oleap runtime not initialized");
  }
  return runtime;
}
