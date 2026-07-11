import { startServer, type StartServerOptions } from "./server.js";

export interface ReactTugPluginOptions extends StartServerOptions {}

/**
 * Vite plugin: starts the react-tug bridge server when the config resolves in
 * development mode. The listener is unref()ed so one-shot dev-mode builds
 * still exit; if another dev process already holds the port, startServer
 * logs and assumes the running instance.
 *
 * ```ts
 * // vite.config.ts
 * import reactTug from "react-tug/vite";
 * export default defineConfig({ plugins: [vue(), reactTug()] });
 * ```
 */
export default function reactTug(options: ReactTugPluginOptions = {}) {
  let started = false;
  return {
    name: "react-tug",
    configResolved(config: { mode: string }) {
      if (config.mode !== "development" || started) return;
      started = true;
      startServer(options).unref();
    },
  };
}
