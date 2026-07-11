# react-tug

Tug an element in your running React app and hand it to a coding agent.

Hold <kbd>Alt</kbd>, click any element, type an instruction — react-tug captures the DOM excerpt and the React component owner stack (read from the fiber tree, with source files where the build provides them) and delivers it to the [OpenCode](https://opencode.ai) CLI, your clipboard, or Cursor.

```
┌──────────────┐   HTTP POST    ┌──────────────┐    spawn     ┌──────────────┐
│    Picker    │ ─────────────► │    Bridge    │ ───────────► │   opencode   │
│  (Browser)   │ ◄───────────── │  (Node.js)   │ ◄─────────── │    (CLI)     │
└──────────────┘      SSE       └──────────────┘    stdout    └──────────────┘
```

## Quick start (Vite)

```bash
npm i -D react-tug
```

```ts
// vite.config.ts — starts the local bridge server in dev only
import reactTug from "react-tug/vite";

export default defineConfig({
  plugins: [react(), reactTug()],
});
```

```ts
// main.tsx — dev only, tree-shaken from production builds
if (import.meta.env.DEV) {
  import("react-tug/picker").then(({ createReactTug, opencodeAdapter }) => {
    createReactTug({ adapter: opencodeAdapter({ getOptions: () => ({ agent: "build" }) }) });
  });
}
```

Not on Vite? Start the bridge from any Node dev-server config with `startServer()` (see below) — the picker itself is plain DOM and works anywhere React does.

For the OpenCode adapter, the CLI must be installed and authenticated:

```bash
npm i -g opencode-ai@latest
opencode auth login
```

Then: hold <kbd>Alt</kbd> (~350ms) → hover highlights elements with their component name → click → type what you want changed → Enter. OpenCode edits your code; your dev server hot-reloads it.

## Adapters

```ts
import { createReactTug, clipboardAdapter, cursorAdapter, opencodeAdapter } from "react-tug/picker";
```

| Adapter | What it does |
|---|---|
| `clipboardAdapter()` | Copies the element context — paste it into any agent (Claude Code, ChatGPT, …). The default. |
| `cursorAdapter()` | Opens Cursor with the context + your instruction via deeplink. |
| `opencodeAdapter(options)` | Streams the prompt to the OpenCode CLI through the local bridge. |

Write your own by implementing the `TugAdapter` interface: `{ name, send(context, instruction?), wantsInstruction? }`.

Run several pickers side by side by giving each its own hotkey — single keys or held combos:

```ts
createReactTug({ adapter: opencodeAdapter() });                          // hold Alt
createReactTug({ adapter: clipboardAdapter(), hotkey: ["Meta", "c"] }); // hold ⌘C
```

## Component stack capture

react-tug reads the fiber tree through the DOM node's `__reactFiber$*` expando — no devtools extension or babel plugin required. Component names resolve in **both development and production** builds (the fiber survives minification), including through `memo` and `forwardRef`, on React 16.8+ — verified against a real React 18 app. Source file/line info comes from `_debugSource`, which development builds provide up to React 18; on React 19, or in production, the stack contains component names only (file resolution for 19 is on the roadmap).

## Using the OpenCode client directly

```ts
import { createOpenCodeAgentProvider } from "react-tug/client";

const provider = createOpenCodeAgentProvider({
  serverUrl: "http://127.0.0.1:6568",   // default
  getOptions: () => ({
    model: "anthropic/claude-sonnet-4-5", // optional
    agent: "build",                        // "build" or "plan"
  }),
  onEvent: (e) => console.log(e),
});

const handle = provider.sendPrompt(`Make this button larger.\n\n${context}`);
const transcript = await handle.done;  // handle.abort() cancels
```

## Starting the bridge without the Vite plugin

```ts
// any Node dev-server config (Next.js, CRA eject, custom Express…)
import { startServer } from "react-tug/server";
if (process.env.NODE_ENV === "development") startServer();
```

Or detached from a script: `npx react-tug && vite` / `npx react-tug --stop`.

## How runs execute

By default the bridge boots a persistent `opencode serve` on first use via the official [`@opencode-ai/sdk`](https://www.npmjs.com/package/@opencode-ai/sdk) and drives it with structured API calls. That gives you:

- **No cold start per prompt** — one OpenCode server handles every run.
- **Session continuity** — grabs from the same picker continue one conversation, so "now make it blue instead" works.
- **Live streaming** — `delta` events as the agent writes, typed `tool` events as it edits.
- **Undo** — `POST /api/undo` (or `provider.undo()`) reverts the last change via `session.revert`.

If the sdk can't boot (binary missing, port conflict), the bridge transparently falls back to spawning `opencode run` per prompt. Pin a mode with `backend: "sdk" | "cli"`.

### Server API

| Endpoint | Method | Description |
|---|---|---|
| `/health` | GET | Liveness check → `{ ok: true, name: "react-tug" }` |
| `/api/prompt` | POST | `{ prompt, options }` → SSE stream of agent events |
| `/api/abort` | POST | `{ sessionId }` → aborts the running session |
| `/api/undo` | POST | reverts the last change (sdk backend; 409 when nothing to undo) |

SSE events: `start`, `delta`, `message`, `tool`, `raw`, `error`, `done`.

### Options

| `startServer()` / `reactTug()` option | Default | |
|---|---|---|
| `port` | `6568` (or `REACT_TUG_PORT`) | vue-tug uses 6567, so both can run at once |
| `host` | `127.0.0.1` | |
| `backend` | `"auto"` | `"sdk"` (persistent server) or `"cli"` (spawn per prompt) |
| `sdkPort` | bridge port + 1000 | port for the persistent `opencode serve` |
| `opencodeBin` | `opencode` on PATH | cli backend only |
| `directory` | server cwd | working dir for OpenCode runs |
| `extraArgs` | `[]` | appended to every `opencode run` (cli backend) |
| `allowedOrigins` | localhost origins | strings or RegExps |
| `token` | off | shared secret, see below |

## Security

The bridge executes a code-editing CLI on your machine, so it ships locked down:

- Binds to `127.0.0.1` only.
- **Origin allowlist**: browser requests from non-localhost origins are rejected with 403 *before* anything is spawned — a malicious website in your browser cannot drive your agent. Configure `allowedOrigins` if your dev server runs on a custom host.
- **Host header validation** rejects DNS-rebinding attacks.
- **Optional shared token**: set `token` on the server and the same `token` on `opencodeAdapter()` / `createOpenCodeAgentProvider()` to require `x-react-tug-token` on every API call.

Only run the bridge in local development. Never expose the port publicly.

## Related

[vue-tug](https://www.npmjs.com/package/vue-tug) is the same tool for Vue. The picker design descends from vue-grab (MIT © 2025 Mohil Garg); the fiber-walking here is an independent implementation of the standard React devtools technique.

## License

MIT
