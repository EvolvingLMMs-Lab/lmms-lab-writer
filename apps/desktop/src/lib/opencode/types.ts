import type {
  FormDetail,
  OpenCodeEvent,
  PermissionRequest,
  SessionInfo as SdkSessionInfo,
  SessionStatus as SdkSessionStatus,
  SessionMessageAssistant,
  SessionMessageAssistantReasoning,
  SessionMessageAssistantText,
  SessionMessageAssistantTool,
  SessionMessageUser,
} from "@opencode/client";

// Legacy review components still use these types.
export type FileDiff = {
  file: string;
  before: string;
  after: string;
  additions: number;
  deletions: number;
};

export type PendingEdit = {
  id: string;
  filePath: string;
  before: string;
  after: string;
  additions: number;
  deletions: number;
  timestamp: number;
  toolPartId: string;
  messageId?: string;
  status: "pending" | "accepted" | "rejected";
};

export type SessionInfo = SdkSessionInfo;
export type SessionStatus = SdkSessionStatus;
export type Message = SessionMessageUser | SessionMessageAssistant;
export type UserMessage = SessionMessageUser;
export type AssistantMessage = SessionMessageAssistant;
export type Part =
  | SessionMessageAssistantText
  | SessionMessageAssistantReasoning
  | SessionMessageAssistantTool;
export type TextPart = SessionMessageAssistantText;
export type ReasoningPart = SessionMessageAssistantReasoning;
export type ToolPart = SessionMessageAssistantTool;
export type CurrentForm = FormDetail;
export type Permission = PermissionRequest;
export type Event = OpenCodeEvent;

export type OpenCodeConnection = {
  baseUrl: string;
  authorization: string;
  version: string;
  source: string;
};

export type ToolInfo = {
  icon: string;
  title: string;
  subtitle?: string;
  filePath?: string;
};

export function getToolInfo(tool: string, input: Record<string, unknown> = {}): ToolInfo {
  const filename = (path: string) => path.replace(/\\/g, "/").split("/").pop() || path;
  const truncate = (value: string, max = 80) =>
    value.length > max ? `${value.slice(0, max)}...` : value;
  const filePath =
    typeof input.filePath === "string"
      ? input.filePath
      : typeof input.file_path === "string"
        ? input.file_path
        : undefined;
  const text = (key: string) => (typeof input[key] === "string" ? input[key] : undefined);

  switch (tool) {
    case "read":
      return {
        icon: "glasses",
        title: "Reading",
        subtitle: filePath ? filename(filePath) : undefined,
        filePath,
      };
    case "list":
      return {
        icon: "list",
        title: "Listing",
        subtitle: text("path") ? filename(text("path") as string) : undefined,
      };
    case "glob":
    case "grep":
      return {
        icon: "search",
        title: tool === "glob" ? "Glob" : "Grep",
        subtitle: truncate(text("pattern") || ""),
      };
    case "webfetch":
      return { icon: "globe", title: "Fetching", subtitle: truncate(text("url") || "") };
    case "task":
      return {
        icon: "bot",
        title: `Agent: ${text("subagent_type") || "task"}`,
        subtitle: truncate(text("description") || ""),
      };
    case "bash":
      return {
        icon: "terminal",
        title: "Bash",
        subtitle: truncate(text("command") || text("description") || ""),
      };
    case "edit":
    case "write":
      return {
        icon: tool === "edit" ? "edit" : "file-plus",
        title: tool === "edit" ? "Editing" : "Writing",
        subtitle: filePath ? filename(filePath) : undefined,
        filePath,
      };
    case "todowrite":
    case "todocreate":
    case "todoupdate":
      return {
        icon: "checklist",
        title: "Updating tasks",
        subtitle: truncate(text("subject") || ""),
      };
    case "todoread":
    case "todolist":
      return { icon: "checklist", title: "Listing tasks" };
    case "question":
    case "askuserquestion":
      return { icon: "help-circle", title: "Question", subtitle: "Waiting for input" };
    case "mcp":
      return { icon: "plug", title: "MCP", subtitle: text("tool") || text("name") };
    default:
      return { icon: "tool", title: tool, subtitle: truncate(JSON.stringify(input).slice(0, 60)) };
  }
}
