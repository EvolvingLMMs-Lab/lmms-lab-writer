"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import type { ToolPart } from "@/lib/opencode/types";
import { getToolInfo } from "@/lib/opencode/types";
import { ChevronIcon, ToolIcon } from "./icons";
import { parseTasks, TasksDisplay } from "./tasks-display";
import { formatValue } from "./utils";

type ContentItem =
  | { type: "text"; text: string }
  | { type: "file"; uri: string; name?: string | null };

function contentText(items: readonly ContentItem[]): string {
  return items
    .map((item) => (item.type === "text" ? item.text : `[file: ${item.name ?? item.uri}]`))
    .join("\n");
}

function outputText(part: ToolPart): string {
  if (part.state.status === "completed") return contentText(part.state.content);
  if (part.state.status === "error") {
    return part.state.content ? contentText(part.state.content) : part.state.error.message;
  }
  return "";
}

function errorText(part: ToolPart): string | undefined {
  return part.state.status === "error" ? part.state.error.message : undefined;
}

function tasksFromOutput(value: string) {
  if (!value) return null;
  try {
    return parseTasks(JSON.parse(value));
  } catch {
    return null;
  }
}

export function ToolDisplay({
  part,
  onFileClick,
}: {
  part: ToolPart;
  onFileClick?: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const input =
    typeof part.state.input === "object" && part.state.input !== null ? part.state.input : {};
  const info = getToolInfo(part.name, input);
  if (["question", "askuserquestion"].includes(part.name.toLowerCase())) {
    info.subtitle = part.state.status === "completed" ? "Question answered" : "Waiting for your answer";
  }
  const isRunning = part.state.status === "running" || part.state.status === "streaming";
  const error = errorText(part);
  const output = outputText(part);
  const isTaskTool = ["todowrite", "todocreate", "todolist", "todoread", "todoupdate"].includes(
    part.name.toLowerCase(),
  );
  const tasks = isTaskTool ? (parseTasks(input) ?? tasksFromOutput(output)) : null;
  const clickablePath = info.filePath ?? info.subtitle;
  const isClickableFile =
    onFileClick &&
    clickablePath &&
    /\.(tex|bib|cls|sty|txt|md|json|yaml|yml|py|js|ts|tsx|css|html|pdf|log|aux|gz|xdv|fdb_latexmk|synctex)$/i.test(
      clickablePath,
    );
  const hasDetails = Object.keys(input).length > 0 || output.length > 0 || Boolean(tasks);
  const added = output.match(/\+(\d+)/)?.[1];
  const deleted = output.match(/-(\d+)/)?.[1];

  return (
    <div
      className={`text-[13px] bg-accent-hover hover:bg-surface-secondary ${error ? "bg-red-50" : ""}`}
    >
      <div className="text-[13px] bg-accent-hover flex items-center gap-3 px-3 py-2">
        {isRunning ? <Spinner className="size-4" /> : <ToolIcon tool={part.name} />}
        {isClickableFile && clickablePath ? (
          <button
            type="button"
            onClick={() => onFileClick?.(clickablePath)}
            className="text-left text-foreground-secondary hover:underline truncate flex-1"
          >
            {info.subtitle || info.title}
          </button>
        ) : hasDetails ? (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            className="text-left truncate flex-1"
          >
            {info.subtitle || info.title}
          </button>
        ) : (
          <span className="truncate flex-1">{info.subtitle || info.title}</span>
        )}
        {(added || deleted) && (
          <span className="text-[10px]">
            +{added ?? 0} -{deleted ?? 0}
          </span>
        )}
        {hasDetails && (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-label={expanded ? "Collapse" : "Expand"}
          >
            <ChevronIcon className={`size-4 ${expanded ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="border-t border-border bg-background p-3 space-y-2">
          {tasks && <TasksDisplay tasks={tasks} />}
          {!tasks && Object.keys(input).length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase text-muted">Input</div>
              {Object.entries(input).map(([key, value]) => (
                <div key={key} className="font-mono text-xs break-all">
                  <span className="text-accent">{key}: </span>
                  <span className="text-foreground-secondary">{formatValue(value)}</span>
                </div>
              ))}
            </div>
          )}
          {!tasks && output && (
            <pre className="text-xs text-muted whitespace-pre-wrap break-all max-h-48 overflow-auto">
              {output}
            </pre>
          )}
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
      )}
      {error && !expanded && <p className="px-3 pb-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
