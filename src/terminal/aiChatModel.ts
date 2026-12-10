import type { AiChatSource } from "@/contracts/api";

// Ask anything (#165): pure helpers for the chat sheet (tested): the light
// formatting Claude is asked to use (paragraphs, "- " bullets, **bold**) as
// blocks React can render without HTML, and the "what it read" label.

export interface Span {
  text: string;
  bold: boolean;
}

export type Block = { kind: "p"; spans: Span[] } | { kind: "ul"; items: Span[][] };

/** "a **b** c" → spans; an unclosed ** stays as text. */
export function spans(line: string): Span[] {
  const out: Span[] = [];
  const parts = line.split("**");
  // An odd count of ** leaves the last one unpaired: glue it back as text.
  const paired = parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), parts.slice(-2).join("**")];
  paired.forEach((text, i) => {
    if (text) out.push({ text, bold: i % 2 === 1 });
  });
  return out;
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;

/** The answer as paragraphs and bullet lists. Headings' #s are dropped; nothing is ever HTML. */
export function chatBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: "p", spans: spans(paragraph.join(" ")) });
    paragraph = [];
  };
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.replace(/^\s*#{1,6}\s+/, "").trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    if (BULLET.test(line)) {
      flush();
      const item = spans(line.replace(BULLET, "").trim());
      const last = blocks.at(-1);
      if (last?.kind === "ul") last.items.push(item);
      else blocks.push({ kind: "ul", items: [item] });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

const SOURCE_LABEL: Record<AiChatSource, string> = {
  plan: "today's plan",
  positions: "positions",
  journal: "journal",
  flow: "Flow board",
  quotes: "prices",
  setup: "setups",
  screener: "screener",
  value: "value screen",
  evidence: "research",
  regime: "market regime",
  results: "results calendar",
};

/** "today's plan, prices" (each once, in the order read), or null when nothing was read. */
export function sourcesLabel(sources: readonly AiChatSource[]): string | null {
  const names = [...new Set(sources)].map((source) => SOURCE_LABEL[source] ?? source);
  return names.length ? names.join(", ") : null;
}

/** Suggested first questions, shown while the chat is empty (the issue's three). */
export const CHAT_SUGGESTIONS = ["Strongest idea today and why?", "How did my trades do this month?", "What's the market regime?"] as const;
