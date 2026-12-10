"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import { askAi, clearAi, MAX_QUESTIONS, retryAi, stopAi, useChat, type ChatAnswer } from "@/client/aiChat";
import { useAiEnabled } from "@/client/aiFeed";
import { asOfLabel } from "./AiExplain";
import { CHAT_SUGGESTIONS, chatBlocks, sourcesLabel, type Span } from "./aiChatModel";
import { Icons } from "./icons";
import { Button, EmptyState, Glyph, IconButton, Pill } from "./kit";
import "./ai.css";
import "./aiChat.css";

// ✦ Ask anything (#165): a side sheet with a chat over Tradex's own data.
// Opened from the ✦ button in the top bar or "Ask AI…" in ⌘K; renders nothing
// unless the server has an API key (useAiEnabled). Empty, it shows three
// suggested questions; each answer streams in, says what it is reading while
// it reads, and ends with one line: "AI · from Tradex data as of … · Not
// advice". The conversation lives in this tab only (src/client/aiChat.ts).

let sheetOpen = false;
const listeners = new Set<() => void>();
const setOpen = (open: boolean) => {
  sheetOpen = open;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Open the Ask AI sheet (⌘K's "Ask AI…"). */
export const openAskAi = () => setOpen(true);
export const closeAskAi = () => setOpen(false);
const useSheetOpen = () => useSyncExternalStore(subscribe, () => sheetOpen, () => false);

/** The top bar's ✦ button and the sheet it opens; nothing at all when AI is off. */
export function AskAiButton() {
  const enabled = useAiEnabled();
  const open = useSheetOpen();
  const button = useRef<HTMLButtonElement>(null);
  if (!enabled) return null;
  return (
    <>
      <IconButton
        ref={button}
        label="Ask AI"
        title="✦ Ask AI about your plan, trades and setups"
        icon={
          <span className="tx-ai-spark" aria-hidden="true">
            ✦
          </span>
        }
        pressed={open}
        aria-expanded={open}
        aria-controls="tx-aichat"
        className="tx-tb-btn tx-aichat-btn"
        onClick={() => setOpen(!open)}
      />
      {open && (
        <AiChatSheet
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function AiChatSheet({ onClose }: { onClose: () => void }) {
  const entries = useChat();
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const last = entries.at(-1);
  const busy = last?.role === "assistant" && last.state === "streaming";
  const questions = entries.filter((entry) => entry.role === "user").length;
  const full = questions >= MAX_QUESTIONS;

  useEffect(() => input.current?.focus(), []);
  // Follow the answer as it streams.
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  const send = (text: string) => {
    if (!text.trim() || busy || full) return;
    setDraft("");
    void askAi(text);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(draft);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(draft);
    }
  };

  return (
    <aside
      id="tx-aichat"
      className="tx-aichat"
      role="dialog"
      aria-label="Ask AI"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="tx-aichat-head">
        <span className="tx-ai-spark" aria-hidden="true">
          ✦
        </span>
        <h2>Ask AI</h2>
        <span className="tx-aichat-grow" />
        {entries.length > 0 && <IconButton size="sm" label="New chat" icon={<Icons.plus size={15} />} onClick={clearAi} />}
        <IconButton size="sm" label="Close" icon={<Icons.x size={15} />} onClick={onClose} />
      </header>

      <div ref={log} className="tx-aichat-log" aria-live="polite" aria-busy={busy || undefined}>
        {entries.length === 0 ? (
          <div className="tx-aichat-start">
            {CHAT_SUGGESTIONS.map((text) => (
              <Button key={text} size="sm" variant="secondary" onClick={() => send(text)}>
                {text}
              </Button>
            ))}
          </div>
        ) : (
          entries.map((entry, i) =>
            entry.role === "user" ? (
              <p key={i} className="tx-aichat-q">
                {entry.text}
              </p>
            ) : (
              <Answer key={i} answer={entry} last={i === entries.length - 1} />
            ),
          )
        )}
      </div>

      <form className="tx-aichat-form" onSubmit={onSubmit}>
        <textarea
          ref={input}
          className="tx-input tx-aichat-input"
          rows={1}
          value={draft}
          maxLength={1000}
          placeholder={full ? "Start a new chat to ask more" : "Ask about your plan, trades, setups…"}
          aria-label="Your question"
          disabled={full}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {busy ? (
          <IconButton label="Stop" icon={<Glyph.pause size={15} />} variant="secondary" onClick={stopAi} />
        ) : (
          <IconButton label="Ask" icon={<Icons.chevronUp size={16} />} variant="secondary" type="submit" disabled={!draft.trim() || full} />
        )}
      </form>
    </aside>
  );
}

function Answer({ answer, last }: { answer: ChatAnswer; last: boolean }) {
  if (answer.state === "off")
    return (
      <EmptyState compact title="AI is off">
        The server has no Anthropic API key.
      </EmptyState>
    );
  if (answer.state === "capped")
    return (
      <EmptyState compact kind="closed" title="Daily AI limit reached">
        {answer.error}
      </EmptyState>
    );
  if (answer.state === "error" && !answer.text)
    return (
      <EmptyState compact kind="error" title="Couldn't answer" onRetry={last ? retryAi : undefined}>
        {answer.error}
      </EmptyState>
    );
  const sources = sourcesLabel(answer.sources);
  return (
    <div className="tx-aichat-a">
      {chatBlocks(answer.text).map((block, i) =>
        block.kind === "p" ? (
          <p key={i}>
            <Text spans={block.spans} />
          </p>
        ) : (
          <ul key={i}>
            {block.items.map((item, j) => (
              <li key={j}>
                <Text spans={item} />
              </li>
            ))}
          </ul>
        ),
      )}
      {answer.state === "streaming" && <EmptyState inline kind="loading" title={answer.reading ?? (answer.text ? "Writing" : "Thinking")} />}
      {answer.state === "error" && <Pill tone="warn">Stopped: {answer.error}</Pill>}
      {answer.state === "done" && answer.unverified.length > 0 && (
        <Pill tone="warn" icon={<Glyph.warning size={12} />} title="These numbers aren't in the Tradex data this answer read: Claude may have made them up.">
          Unverified: {answer.unverified.join(", ")}
        </Pill>
      )}
      {answer.state === "done" && (
        <p className="tx-aichat-meta">
          <Pill tone="accent" icon={<span aria-hidden="true">✦</span>}>
            AI
          </Pill>
          {sources ? `from Tradex data as of ${answer.asOf ? asOfLabel(answer.asOf) : "now"} · ${sources}` : "read no Tradex data"}
          {answer.cutOff ? " · cut off" : ""} · Not advice
        </p>
      )}
    </div>
  );
}

function Text({ spans }: { spans: Span[] }) {
  return spans.map((span, i) => (span.bold ? <b key={i}>{span.text}</b> : <span key={i}>{span.text}</span>));
}
