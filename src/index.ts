/**
 * Root entry (browser-safe): picker, adapters, and the OpenCode client.
 * Node-side pieces live in "react-tug/server" and "react-tug/vite".
 */
export { createReactTug } from "./picker/index.js";
export type { CreateReactTugOptions, ReactTug } from "./picker/index.js";
export { captureContext, formatTugPrompt } from "./picker/context.js";
export { clipboardAdapter } from "./adapters/clipboard.js";
export { cursorAdapter } from "./adapters/cursor.js";
export { opencodeAdapter, type OpenCodeAdapterOptions } from "./adapters/opencode.js";
export { createOpenCodeAgentProvider } from "./client.js";
export type {
  OpenCodeAgentProvider,
  OpenCodeAgentProviderOptions,
  SendPromptHandle,
} from "./client.js";
export type {
  AgentEvent,
  AgentStatus,
  OpenCodeRunOptions,
  PromptRequest,
  TugAdapter,
  TugContext,
  ComponentStackEntry,
} from "./types.js";
export { DEFAULT_PORT } from "./types.js";
