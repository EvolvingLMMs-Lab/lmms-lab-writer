import type { OpenCodeConnection } from "@/lib/opencode/types";

export type OpenCodeDaemonStatus = "stopped" | "starting" | "running" | "unavailable";

export type Props = {
  className?: string;
  connection?: OpenCodeConnection | null;
  directory?: string;
  autoConnect?: boolean;
  daemonStatus?: OpenCodeDaemonStatus;
  onStartOpenCode?: () => Promise<void>;
  onConnectOpenCode?: () => Promise<void>;
  onConnectManual?: (url: string, password: string) => Promise<void>;
  onMaxReconnectFailed?: () => void;
  onFileClick?: (path: string) => void;
  pendingMessage?: string | null;
  onPendingMessageSent?: () => void;
};

export type TaskItem = {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  priority?: "low" | "medium" | "high";
};

export type AttachedFile = { url: string; mime: string; filename: string };
