"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { FolderIcon, TerminalIcon } from "./icons";
import type { OpenCodeDaemonStatus } from "./types";

type Props = {
  connecting: boolean;
  error: string | null;
  daemonStatus?: OpenCodeDaemonStatus;
  hasProject?: boolean;
  onStart?: () => Promise<void>;
  onConnect?: () => Promise<void>;
  onConnectManual?: (url: string, password: string) => Promise<void>;
};

export function OnboardingState({
  connecting,
  error,
  daemonStatus,
  hasProject,
  onStart,
  onConnect,
  onConnectManual,
}: Props) {
  const [showManual, setShowManual] = useState(false);
  const [url, setUrl] = useState("http://127.0.0.1:4096");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  if (!hasProject) {
    return (
      <div className="flex-1 flex flex-col p-4 overflow-y-auto">
        <div className="m-auto max-w-xs text-center space-y-3">
          <FolderIcon className="size-10 mx-auto text-muted" />
          <h3 className="text-sm">Open a Project</h3>
          <p className="text-xs text-muted">Open a LaTeX project folder to use AI features</p>
        </div>
      </div>
    );
  }

  const run = async (action: (() => Promise<void>) | undefined) => {
    if (!action) return;
    setSubmitting(true);
    setManualError(null);
    try {
      await action();
    } catch (cause) {
      setManualError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 overflow-y-auto">
      <div className="m-auto w-full max-w-xs space-y-4">
        <div className="text-center space-y-2">
          <TerminalIcon className="size-10 mx-auto text-muted" />
          <h3 className="text-sm">OpenCode 2.x</h3>
          <p className="text-xs text-muted">Start a local service or connect to an existing one.</p>
        </div>
        {daemonStatus === "unavailable" && (
          <div className="border border-border p-3 space-y-2 text-xs">
            <p className="font-medium">Install OpenCode 2.x</p>
            <code className="block break-all">npm install -g @opencode/cli</code>
            <code className="block break-all">brew install anomalyco/tap/opencode-v2</code>
          </div>
        )}
        {(error || manualError) && (
          <p className="border border-red-200 bg-red-50 p-2 text-xs text-red-600">
            {manualError || error}
          </p>
        )}
        <div className="space-y-2">
          <button
            type="button"
            disabled={submitting || connecting || !onStart}
            onClick={() => void run(onStart)}
            className="w-full px-3 py-2 bg-foreground text-background text-xs disabled:opacity-50"
          >
            {submitting || connecting ? <Spinner className="size-4 mx-auto" /> : "Start OpenCode"}
          </button>
          <button
            type="button"
            disabled={submitting || connecting || !onConnect}
            onClick={() => void run(onConnect)}
            className="w-full px-3 py-2 border border-border text-xs hover:border-accent disabled:opacity-50"
          >
            Connect to existing service
          </button>
          <button
            type="button"
            onClick={() => setShowManual(!showManual)}
            className="w-full text-xs text-muted hover:text-accent"
          >
            {showManual ? "Hide manual connection" : "Connect by URL"}
          </button>
        </div>
        {showManual && (
          <form
            className="border border-border p-3 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (onConnectManual) void run(() => onConnectManual(url, password));
            }}
          >
            <label htmlFor="opencode-server-url" className="block text-xs">
              Server URL
            </label>
            <input
              id="opencode-server-url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              className="w-full border border-border bg-transparent p-2 text-xs"
              required
            />
            <label htmlFor="opencode-server-password" className="block text-xs">
              Password
            </label>
            <input
              id="opencode-server-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full border border-border bg-transparent p-2 text-xs"
            />
            <button
              type="submit"
              disabled={submitting || !onConnectManual}
              className="w-full px-3 py-2 bg-foreground text-background text-xs disabled:opacity-50"
            >
              Connect
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
