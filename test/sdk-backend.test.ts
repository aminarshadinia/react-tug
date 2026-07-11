import { afterAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { startServer } from "../src/server.js";
import type { OpencodeInstance } from "../src/backend.js";
import type { AgentEvent } from "../src/types.js";

let nextPort = 17570;
const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) server.close();
});

interface FakeLog {
  created: number;
  prompts: { sessionId: string; body: Record<string, unknown> }[];
  reverted: { sessionId: string; messageID: string }[];
  aborted: string[];
}

function fakeOpencode(log: FakeLog): OpencodeInstance {
  let sessionCounter = 0;
  return {
    server: { close() {} },
    client: {
      session: {
        async create() {
          log.created++;
          return { data: { id: `oc-session-${++sessionCounter}` } };
        },
        async promptAsync(req: any) {
          log.prompts.push({ sessionId: req.path.id, body: req.body });
          return {};
        },
        async abort(req: any) {
          log.aborted.push(req.path.id);
          return {};
        },
        async revert(req: any) {
          log.reverted.push({ sessionId: req.path.id, messageID: req.body.messageID });
          return {};
        },
      },
      event: {
        async subscribe() {
          const sid = `oc-session-${sessionCounter}`;
          async function* stream() {
            const part = (extra: object) => ({
              type: "message.part.updated",
              properties: { part: { sessionID: sid, messageID: "msg-1", ...extra } },
            });
            yield part({ id: "p1", type: "text", text: "Chan" });
            yield part({ id: "p1", type: "text", text: "Changing the color" });
            yield part({ id: "t1", type: "tool", tool: "edit", state: { status: "running" } });
            yield { type: "session.idle", properties: { sessionID: sid } };
          }
          return { stream: stream() };
        },
      },
    },
  };
}

function newLog(): FakeLog {
  return { created: 0, prompts: [], reverted: [], aborted: [] };
}

function boot(log: FakeLog): Promise<number> {
  const port = nextPort++;
  const server = startServer({
    port,
    verbose: false,
    backend: "sdk",
    sdkFactory: async () => fakeOpencode(log),
  });
  servers.push(server);
  return new Promise((resolve, reject) => {
    server.once("listening", () => resolve(port));
    server.once("error", reject);
  });
}

async function prompt(port: number, body: object): Promise<AgentEvent[]> {
  const res = await fetch(`http://127.0.0.1:${port}/api/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  return text
    .split("\n\n")
    .map((frame) => frame.split("\n").find((l) => l.startsWith("data: ")))
    .filter((line): line is string => !!line)
    .map((line) => JSON.parse(line.slice(6)) as AgentEvent);
}

describe("sdk backend", () => {
  it("streams start, deltas, tool, message, done from structured events", async () => {
    const log = newLog();
    const port = await boot(log);
    const events = await prompt(port, { prompt: "make it green" });

    expect(events[0]).toEqual({ type: "start", sessionId: "oc-session-1" });
    expect(events).toContainEqual({ type: "delta", text: "Chan" });
    expect(events).toContainEqual({ type: "delta", text: "ging the color" });
    expect(events).toContainEqual({ type: "tool", name: "edit", detail: "running" });
    expect(events).toContainEqual({ type: "message", text: "Changing the color" });
    expect(events.at(-1)).toEqual({ type: "done", exitCode: 0 });
  });

  it("forwards model, agent, and prompt text to the sdk", async () => {
    const log = newLog();
    const port = await boot(log);
    await prompt(port, {
      prompt: "hello",
      options: { model: "anthropic/claude-sonnet-4-5", agent: "build" },
    });

    expect(log.prompts).toHaveLength(1);
    const body = log.prompts[0].body as any;
    expect(body.parts).toEqual([{ type: "text", text: "hello" }]);
    expect(body.model).toEqual({ providerID: "anthropic", modelID: "claude-sonnet-4-5" });
    expect(body.agent).toBe("build");
  });

  it("reuses one OpenCode session for the same client session key", async () => {
    const log = newLog();
    const port = await boot(log);
    await prompt(port, { prompt: "first", options: { sessionId: "tug-abc" } });
    await prompt(port, { prompt: "second", options: { sessionId: "tug-abc" } });
    await prompt(port, { prompt: "other", options: { sessionId: "tug-xyz" } });

    expect(log.created).toBe(2);
    expect(log.prompts[0].sessionId).toBe(log.prompts[1].sessionId);
    expect(log.prompts[2].sessionId).not.toBe(log.prompts[0].sessionId);
  });

  it("undoes the last change via session.revert", async () => {
    const log = newLog();
    const port = await boot(log);

    // Nothing to undo yet.
    const early = await fetch(`http://127.0.0.1:${port}/api/undo`, { method: "POST" });
    expect(early.status).toBe(409);

    await prompt(port, { prompt: "make it green" });
    const res = await fetch(`http://127.0.0.1:${port}/api/undo`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reverted: true });
    expect(log.reverted).toEqual([{ sessionId: "oc-session-1", messageID: "msg-1" }]);

    // Undo is one-shot until the next run.
    const again = await fetch(`http://127.0.0.1:${port}/api/undo`, { method: "POST" });
    expect(again.status).toBe(409);
  });
});
