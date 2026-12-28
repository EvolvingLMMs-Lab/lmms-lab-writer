"use client";

import { useAutoAnimate } from "@formkit/auto-animate/react";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { AssistantMessage, Message, ReasoningPart, UserMessage } from "@/lib/opencode/types";
import { ChevronRightIcon } from "./icons";
import { MarkdownText } from "./markdown-text";
import { ToolDisplay } from "./tool-display";

type UserFile = NonNullable<UserMessage["files"]>[number];

function fileUrl(file: UserFile): string {
  if (file.source.type === "uri") return file.source.uri;
  return `data:${file.mime};base64,${file.data}`;
}

export function MessageList({
  messages,
  onFileClick,
}: {
  messages: Message[];
  onFileClick?: (path: string) => void;
}) {
  const turns = useMemo(() => {
    const result: { user: UserMessage; assistants: AssistantMessage[] }[] = [];
    let current: { user: UserMessage; assistants: AssistantMessage[] } | null = null;
    for (const message of messages) {
      if (message.type === "user") {
        if (current) result.push(current);
        current = { user: message, assistants: [] };
      } else if (message.type === "assistant" && current) {
        current.assistants.push(message);
      }
    }
    if (current) result.push(current);
    return result;
  }, [messages]);
  const [turnsParent] = useAutoAnimate({ duration: 200 });

  if (messages.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-muted text-xs">
        <p>Send a message to get started</p>
      </div>
    );
  }

  return (
    <div ref={turnsParent} className="space-y-6">
      {turns.map((turn) => (
        <MessageTurn
          key={turn.user.id}
          user={turn.user}
          assistants={turn.assistants}
          onFileClick={onFileClick}
        />
      ))}
    </div>
  );
}

function MessageTurn({
  user,
  assistants,
  onFileClick,
}: {
  user: UserMessage;
  assistants: AssistantMessage[];
  onFileClick?: (path: string) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const lastAssistant = assistants[assistants.length - 1];
  const endTime = lastAssistant?.time.completed;
  const startTime = user.time.created;

  useEffect(() => {
    if (endTime) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [endTime]);

  const elapsed = endTime || now;
  const images = user.files?.filter((file) => file.mime.startsWith("image/")) ?? [];

  return (
    <div className="space-y-3">
      <div className="border-l-4 border-accent bg-background px-4 py-3">
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {images.map((file) => (
              <a
                key={fileUrl(file)}
                href={fileUrl(file)}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <Image
                  unoptimized
                  src={fileUrl(file)}
                  alt={file.name ?? "Attached"}
                  width={200}
                  height={128}
                  className="max-h-32 max-w-[200px] object-contain border border-border"
                />
              </a>
            ))}
          </div>
        )}
        {user.text && (
          <p className="text-[13px] font-mono leading-relaxed whitespace-pre-wrap break-words">
            {user.text}
          </p>
        )}
      </div>
      <div className="text-[10px] text-muted-foreground">
        {Math.max(0, Math.round((elapsed - startTime) / 1000))}s
      </div>
      <div className="space-y-1 pl-2 border-l border-surface-secondary ml-1">
        {assistants.flatMap((message) =>
          message.content.map((part, index) => {
            const key = `${message.id}-${index}`;
            if (part.type === "text") {
              return (
                <div key={key} className="text-[13px] leading-relaxed text-foreground-secondary">
                  <MarkdownText text={part.text} onFileClick={onFileClick} />
                </div>
              );
            }
            if (part.type === "reasoning") {
              return <ReasoningDisplay key={key} part={part} />;
            }
            return <ToolDisplay key={key} part={part} onFileClick={onFileClick} />;
          }),
        )}
      </div>
    </div>
  );
}

function ReasoningDisplay({ part }: { part: ReasoningPart }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="text-xs border border-border bg-accent-hover p-2">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 text-xs border-0 bg-transparent text-muted w-full text-left"
      >
        <ChevronRightIcon className={`size-3 ${expanded ? "rotate-90" : ""}`} />
        <span>Thinking</span>
        {!expanded && <span className="truncate">{part.text.slice(0, 100)}</span>}
      </button>
      {expanded && <div className="mt-2 text-muted whitespace-pre-wrap">{part.text}</div>}
    </div>
  );
}
