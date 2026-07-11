import { describe, expect, it } from "vitest";
import { formatTugPrompt } from "../src/picker/context.js";
import type { TugContext } from "../src/types.js";

const context: TugContext = {
  html: '<button class="cta">Buy now</button>',
  selectorPath: "div#checkout > button.cta",
  componentStack: [
    {
      componentName: "CheckoutButton",
      fileName: "src/components/CheckoutButton.tsx",
      props: { variant: "primary" },
    },
    { componentName: "CheckoutPage", fileName: "src/views/CheckoutPage.tsx" },
  ],
  element: null as unknown as HTMLElement,
};

describe("formatTugPrompt", () => {
  it("leads with the instruction and wraps context in referenced_element", () => {
    const prompt = formatTugPrompt(context, "Make it green");
    expect(prompt.startsWith("Make it green\n")).toBe(true);
    expect(prompt).toContain("<referenced_element>");
    expect(prompt).toContain("Path: div#checkout > button.cta");
    expect(prompt).toContain('<button class="cta">Buy now</button>');
    expect(prompt).toContain("➤ CheckoutButton (src/components/CheckoutButton.tsx)");
    expect(prompt).toContain('props: {"variant":"primary"}');
    expect(prompt).toContain("↳ CheckoutPage (src/views/CheckoutPage.tsx)");
    expect(prompt.trimEnd().endsWith("</referenced_element>")).toBe(true);
  });

  it("works without an instruction or component stack", () => {
    const prompt = formatTugPrompt({ ...context, componentStack: [] });
    expect(prompt.startsWith("<referenced_element>")).toBe(true);
    expect(prompt).not.toContain("owner stack");
  });
});
