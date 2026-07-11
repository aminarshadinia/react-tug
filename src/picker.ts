/** Browser entry: the picker, adapters, and context helpers. */
export { createReactTug } from "./picker/index.js";
export type { CreateReactTugOptions, ReactTug } from "./picker/index.js";
export { captureContext, formatTugPrompt } from "./picker/context.js";
export { clipboardAdapter } from "./adapters/clipboard.js";
export { cursorAdapter } from "./adapters/cursor.js";
export { opencodeAdapter, type OpenCodeAdapterOptions } from "./adapters/opencode.js";
export type {
  TugAdapter,
  TugContext,
  ComponentStackEntry,
  AgentEvent,
  AgentStatus,
} from "./types.js";
