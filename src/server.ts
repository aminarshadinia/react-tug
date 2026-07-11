import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  TOKEN_HEADER,
  type AgentEvent,
  type PromptRequest,
} from "./types.js";

export interface StartServerOptions {
  port?: number;
  host?: string;
  /** Path to the opencode binary. Defaults to "opencode" on PATH. */
  opencodeBin?: string;
  /** Default working directory for spawned OpenCode processes. */
  directory?: string;
  /** Extra CLI args appended to every `opencode run` invocation. */
  extraArgs?: string[];
  /**
   * Browser origins allowed to call the API. Any localhost/127.0.0.1 origin
   * is allowed by default. Requests without an Origin header (curl, local
   * tools) are always allowed — they run with the same trust as the local
   * user. Requests WITH a non-matching Origin are rejected with 403 before
   * anything is spawned, which is what stops drive-by websites.
   */
  allowedOrigins?: (string | RegExp)[];
  /**
   * Optional shared secret. When set, /api/* requests must carry it in the
   * "x-react-tug-token" header. Pass the same value to the client provider.
   */
  token?: string;
  /** Log to stdout. Default true. */
  verbose?: boolean;
}

interface Session {
  id: string;
  child: ChildProcess;
}

const sessions = new Map<string, Session>();

const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCALHOST_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function pidFilePath(port: number): string {
  return join(tmpdir(), `react-tug-${port}.pid`);
}

function sendSse(res: ServerResponse, event: AgentEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function originAllowed(origin: string | undefined, opts: StartServerOptions): boolean {
  if (!origin) return true; // non-browser client — same trust as the local user
  const allowed = opts.allowedOrigins ?? [LOCALHOST_ORIGIN];
  return allowed.some((entry) =>
    typeof entry === "string" ? entry === origin : entry.test(origin)
  );
}

function hostAllowed(req: IncomingMessage, opts: StartServerOptions): boolean {
  // DNS-rebinding protection: a page on attacker.com resolved to 127.0.0.1
  // still sends "Host: attacker.com". Only accept loopback hosts (or the
  // custom host the server was explicitly bound to).
  const host = req.headers.host;
  if (!host) return false;
  if (LOCALHOST_HOST.test(host)) return true;
  const boundHost = opts.host ?? DEFAULT_HOST;
  return host === boundHost || host.startsWith(`${boundHost}:`);
}

function cors(req: IncomingMessage, res: ServerResponse, opts: StartServerOptions) {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin, opts)) {
    // Echo the specific allowed origin — never "*".
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", `Content-Type, ${TOKEN_HEADER}`);
  }
}

function reject(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error }));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Translate a single OpenCode JSON event line into our AgentEvent shape.
 * OpenCode's JSON output format can evolve; unknown shapes pass through as "raw".
 */
function mapOpenCodeEvent(line: string): AgentEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const data = JSON.parse(trimmed);
    // Common shapes: { type: "text", text }, { type: "tool", name }, message parts, etc.
    if (typeof data?.text === "string") {
      return { type: "message", text: data.text };
    }
    if (typeof data?.type === "string" && data.type.includes("tool")) {
      return {
        type: "tool",
        name: String(data.name ?? data.tool ?? "tool"),
        detail: data.title ?? data.description,
      };
    }
    return { type: "raw", data };
  } catch {
    // Not JSON — plain text output.
    return { type: "message", text: trimmed };
  }
}

function handlePrompt(req: IncomingMessage, res: ServerResponse, opts: StartServerOptions) {
  readBody(req)
    .then((raw) => {
      let body: PromptRequest;
      try {
        body = JSON.parse(raw);
      } catch {
        reject(res, 400, "Invalid JSON body");
        return;
      }
      if (!body?.prompt || typeof body.prompt !== "string") {
        reject(res, 400, "Missing 'prompt' string");
        return;
      }

      const sessionId = body.options?.sessionId ?? randomUUID();
      const bin = opts.opencodeBin ?? "opencode";
      const args = ["run", body.prompt, "--print-logs"];
      if (body.options?.model) args.push("--model", body.options.model);
      if (body.options?.agent) args.push("--agent", body.options.agent);
      if (body.options?.sessionId) args.push("--session", body.options.sessionId);
      if (opts.extraArgs?.length) args.push(...opts.extraArgs);

      const cwd = body.options?.directory ?? opts.directory ?? process.cwd();

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      let child: ChildProcess;
      try {
        child = spawn(bin, args, { cwd, env: process.env });
      } catch (err) {
        sendSse(res, { type: "error", message: `Failed to spawn opencode: ${String(err)}` });
        res.end();
        return;
      }

      sessions.set(sessionId, { id: sessionId, child });
      sendSse(res, { type: "start", sessionId });
      if (opts.verbose !== false) {
        console.log(`[react-tug] session ${sessionId} → ${bin} ${args.join(" ")}`);
      }

      let stdoutBuffer = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdoutBuffer += chunk.toString("utf8");
        const lines = stdoutBuffer.split("\n");
        stdoutBuffer = lines.pop() ?? "";
        for (const line of lines) {
          const event = mapOpenCodeEvent(line);
          if (event) sendSse(res, event);
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8").trim();
        if (text) sendSse(res, { type: "error", message: text });
      });

      child.on("error", (err) => {
        const hint =
          (err as NodeJS.ErrnoException).code === "ENOENT"
            ? " — is OpenCode installed? (npm i -g opencode-ai@latest)"
            : "";
        sendSse(res, { type: "error", message: `${err.message}${hint}` });
        sessions.delete(sessionId);
        res.end();
      });

      child.on("close", (code) => {
        if (stdoutBuffer.trim()) {
          const event = mapOpenCodeEvent(stdoutBuffer);
          if (event) sendSse(res, event);
        }
        sendSse(res, { type: "done", exitCode: code ?? 0 });
        sessions.delete(sessionId);
        res.end();
      });

      // If the browser disconnects, kill the CLI process.
      req.on("close", () => {
        if (!child.killed) child.kill("SIGTERM");
        sessions.delete(sessionId);
      });
    })
    .catch((err) => {
      reject(res, 500, String(err));
    });
}

function handleAbort(req: IncomingMessage, res: ServerResponse) {
  readBody(req).then((raw) => {
    let sessionId: string | undefined;
    try {
      sessionId = JSON.parse(raw)?.sessionId;
    } catch {
      /* fall through */
    }
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (session) {
      session.child.kill("SIGTERM");
      sessions.delete(session.id);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ aborted: true }));
    } else {
      reject(res, 404, "Session not found");
    }
  });
}

/**
 * Start the local bridge server.
 *
 * Prefer the Vite plugin (`react-tug/vite`), which calls this for you in
 * development. For manual setups:
 *
 * ```ts
 * import { startServer } from "react-tug/server";
 * if (process.env.NODE_ENV === "development") startServer();
 * ```
 */
export function startServer(options: StartServerOptions = {}) {
  const port = options.port ?? (Number(process.env.REACT_TUG_PORT) || DEFAULT_PORT);
  const host = options.host ?? DEFAULT_HOST;

  const server = createServer((req, res) => {
    // Security gates run before any routing. See originAllowed/hostAllowed.
    if (!hostAllowed(req, options)) {
      reject(res, 403, "Forbidden: unexpected Host header");
      return;
    }
    const origin = req.headers.origin;
    if (origin && !originAllowed(origin, options)) {
      reject(res, 403, "Forbidden: origin not allowed");
      return;
    }
    cors(req, res, options);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, name: "react-tug" }));
      return;
    }
    if (url.pathname.startsWith("/api/") && options.token) {
      if (req.headers[TOKEN_HEADER] !== options.token) {
        reject(res, 401, "Unauthorized: missing or invalid token");
        return;
      }
    }
    if (req.method === "POST" && url.pathname === "/api/prompt") {
      handlePrompt(req, res, options);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/abort") {
      handleAbort(req, res);
      return;
    }
    reject(res, 404, "Not found");
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      if (options.verbose !== false) {
        console.log(`[react-tug] port ${port} already in use — assuming server is running.`);
      }
    } else {
      throw err;
    }
  });

  server.listen(port, host, () => {
    try {
      writeFileSync(pidFilePath(port), String(process.pid));
    } catch {
      /* pidfile is best-effort — --stop falls back to the health check */
    }
    if (options.verbose !== false) {
      console.log(`[react-tug] listening on http://${host}:${port}`);
    }
  });

  server.on("close", () => {
    try {
      rmSync(pidFilePath(port), { force: true });
    } catch {
      /* ignore */
    }
  });

  return server;
}
