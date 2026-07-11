/** Options forwarded to the OpenCode CLI for each prompt. */
export interface OpenCodeRunOptions {
  /** Model ID, e.g. "anthropic/claude-sonnet-4-5". Falls back to OpenCode's default. */
  model?: string;
  /** OpenCode agent to use, e.g. "build" or "plan". */
  agent?: string;
  /** Working directory for the OpenCode process (your project root). */
  directory?: string;
  /** Continue an existing OpenCode session. */
  sessionId?: string;
}

/** Payload the browser client POSTs to the local server. */
export interface PromptRequest {
  /**
   * The full prompt: the user's instruction plus the element context
   * captured by the picker (HTML snippet, component stack, file locations).
   */
  prompt: string;
  options?: OpenCodeRunOptions;
}

/** Server-Sent Events emitted back to the browser. */
export type AgentEvent =
  | { type: "start"; sessionId: string }
  /** Live streaming fragment (sdk backend). The full text follows as "message". */
  | { type: "delta"; text: string }
  | { type: "message"; text: string }
  | { type: "tool"; name: string; detail?: string }
  | { type: "raw"; data: unknown }
  | { type: "error"; message: string }
  | { type: "done"; exitCode: number };

/** Status callback states for an agent run. */
export type AgentStatus =
  | "idle"
  | "connecting"
  | "running"
  | "completed"
  | "error"
  | "aborted";

/** One entry in the React component owner stack above a grabbed element. */
export interface ComponentStackEntry {
  componentName: string;
  /** Source file, when the build preserves it (e.g. "src/components/Foo.tsx"). */
  fileName?: string;
  /** Serializable snapshot of the component's props (truncated). */
  props?: Record<string, unknown>;
}

/** Everything the picker captures about a grabbed element. */
export interface TugContext {
  /** Human-readable DOM excerpt around the selected element. */
  html: string;
  /** CSS-like selector path from the nearest landmark to the element. */
  selectorPath: string;
  /** React component owner stack, innermost first. Empty if none detected. */
  componentStack: ComponentStackEntry[];
  /** The selected element itself (not serializable — for adapter use only). */
  element: HTMLElement;
}

/**
 * Where a grabbed element goes. Clipboard and Cursor resolve when delivered;
 * agent adapters (OpenCode) may stream events until the run finishes.
 */
export interface TugAdapter {
  name: string;
  /**
   * Deliver a grabbed element. `instruction` is present when the adapter
   * declared `wantsInstruction` and the user typed one in the prompt box.
   */
  send: (context: TugContext, instruction?: string) => Promise<void>;
  /** Show the inline prompt box after selection and pass the text to send(). */
  wantsInstruction?: boolean;
}

export const DEFAULT_PORT = 6568;
export const DEFAULT_HOST = "127.0.0.1";

/** Header carrying the optional shared secret between client and server. */
export const TOKEN_HEADER = "x-react-tug-token";
