import type { TugAdapter, TugContext } from "../types.js";
import { formatTugPrompt } from "../picker/context.js";

/**
 * Opens the grabbed context (plus instruction) in Cursor via its
 * prompt deeplink. Deeplink shape from vue-grab, MIT © 2025 Mohil Garg.
 */
export function cursorAdapter(): TugAdapter {
  return {
    name: "cursor",
    wantsInstruction: true,
    send: async (context: TugContext, instruction?: string) => {
      const url = new URL("cursor://anysphere.cursor-deeplink/prompt");
      url.searchParams.set("text", formatTugPrompt(context, instruction));
      window.open(url.toString(), "_blank");
    },
  };
}
