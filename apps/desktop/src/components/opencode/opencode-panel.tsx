"use client";

import { useAutoAnimate } from "@formkit/auto-animate/react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOpenCode } from "@/lib/opencode/use-opencode";
import { PlusIcon } from "./icons";
import { InputArea } from "./input-area";
import { MessageList } from "./message-list";
import { OnboardingState } from "./onboarding";
import { FormDisplay, PermissionDisplay } from "./question-wizard";
import { EmptyState, SessionList } from "./session-list";
import { CollapsibleTasksBar, parseTasks } from "./tasks-display";
import type { Props } from "./types";

export const OpenCodePanel = memo(function OpenCodePanel({
  className = "",
  connection,
  directory,
  autoConnect = false,
  daemonStatus,
  onStartOpenCode,
  onConnectOpenCode,
  onConnectManual,
  onMaxReconnectFailed,
  onFileClick,
  pendingMessage,
  onPendingMessageSent,
}: Props) {
  const opencode = useOpenCode({ connection, directory, autoConnect });
  const [input, setInput] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<
    { url: string; mime: string; filename: string }[]
  >([]);
  const [showSessionList, setShowSessionList] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pendingMessageSentRef = useRef(false);
  const [panelParent] = useAutoAnimate({ duration: 200 });

  const latestTasks = useMemo(() => {
    for (let i = opencode.messages.length - 1; i >= 0; i -= 1) {
      const message = opencode.messages[i];
      if (message?.type !== "assistant") continue;
      for (let j = message.content.length - 1; j >= 0; j -= 1) {
        const part = message.content[j];
        if (part?.type !== "tool") continue;
        if (
          !["todowrite", "todocreate", "todolist", "todoread", "todoupdate"].includes(
            part.name.toLowerCase(),
          )
        )
          continue;
        const input =
          typeof part.state.input === "object" && part.state.input !== null ? part.state.input : {};
        const tasks = parseTasks(input);
        if (tasks) return tasks;
        if (part.state.status === "completed") {
          const output = part.state.content
            .map((item) => (item.type === "text" ? item.text : ""))
            .join("\n");
          try {
            const parsed = parseTasks(JSON.parse(output));
            if (parsed) return parsed;
          } catch {
            // Ignore non-JSON tool output.
          }
        }
      }
    }
    return null;
  }, [opencode.messages]);

  const messageCount = opencode.messages.length;
  useEffect(() => {
    if (messageCount > 0) messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messageCount]);

  useEffect(() => {
    const sendPending = async () => {
      if (
        !pendingMessage ||
        pendingMessageSentRef.current ||
        !opencode.connected ||
        opencode.configLoading
      )
        return;
      let sessionId = opencode.currentSessionId;
      if (!sessionId) {
        const session = await opencode.createSession();
        if (!session) {
          onPendingMessageSent?.();
          return;
        }
        sessionId = session.id;
      }
      pendingMessageSentRef.current = true;
      try {
        await opencode.sendMessage(pendingMessage);
        onPendingMessageSent?.();
      } catch (error) {
        console.error("[OpenCode] Error sending pending message:", error);
      }
    };
    void sendPending();
  }, [pendingMessage, opencode, onPendingMessageSent]);

  useEffect(() => {
    if (opencode.maxReconnectFailed) onMaxReconnectFailed?.();
  }, [opencode.maxReconnectFailed, onMaxReconnectFailed]);

  const handleNewSession = useCallback(async () => {
    const session = await opencode.createSession();
    if (session) {
      await opencode.selectSession(session.id);
      setShowSessionList(false);
    }
  }, [opencode]);

  const handleSend = useCallback(async () => {
    const content = input.trim();
    if (!content && attachedFiles.length === 0) return;
    const files = [...attachedFiles];
    setInput("");
    setAttachedFiles([]);
    await opencode.sendMessage(content, files.length > 0 ? files : undefined);
  }, [input, attachedFiles, opencode]);

  const isWorking = opencode.status.type === "busy" || opencode.status.type === "retry";
  const errorBanner = opencode.error ? (
    <div className="flex items-center justify-between gap-2 border-b border-border bg-red-50 px-3 py-2 text-xs text-red-600">
      <span className="min-w-0 flex-1 break-words">{opencode.error}</span>
      <button
        type="button"
        onClick={() => void opencode.reload()}
        className="shrink-0 border border-red-300 px-2 py-1"
      >
        Retry
      </button>
    </div>
  ) : null;
  const configBanner =
    opencode.configLoading && !opencode.error && opencode.providers.length === 0 ? (
      <div className="border-b border-border bg-accent-hover px-3 py-2 text-xs text-muted">
        Loading providers and models…
      </div>
    ) : null;

  if (!opencode.connected) {
    return (
      <div className={`flex flex-col bg-background min-h-0 ${className}`}>
        <OnboardingState
          connecting={opencode.connecting || daemonStatus === "starting"}
          error={opencode.error}
          daemonStatus={daemonStatus}
          hasProject={!!directory}
          onStart={onStartOpenCode}
          onConnect={onConnectOpenCode}
          onConnectManual={onConnectManual}
        />
      </div>
    );
  }

  if (!opencode.currentSessionId || showSessionList) {
    return (
      <div className={`flex h-full flex-col ${className}`}>
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <h2 className="text-xs font-mono font-medium uppercase tracking-wider">Chats</h2>
          <button
            type="button"
            onClick={handleNewSession}
            className="text-[10px] font-mono px-2 py-1 border border-border hover:border-accent"
          >
            + New
          </button>
        </div>
        {configBanner}
        {errorBanner}
        <div className="flex-1 overflow-y-auto">
          <SessionList
            sessions={opencode.sessions}
            currentSessionId={opencode.currentSessionId}
            onSelect={(id) => {
              void opencode.selectSession(id);
              setShowSessionList(false);
            }}
            onDelete={opencode.deleteSession}
            onNewSession={handleNewSession}
          />
        </div>
      </div>
    );
  }

  const currentSession = opencode.sessions.find(
    (session) => session.id === opencode.currentSessionId,
  );

  return (
    <div ref={panelParent} className={`flex h-full flex-col bg-accent-hover/50 ${className}`}>
      <div className="border-b border-border bg-background px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => setShowSessionList(true)}
              className="text-[10px] text-muted hover:text-accent"
            >
              Chats
            </button>
            <h2 className="text-xs font-medium truncate">{currentSession?.title || "New Chat"}</h2>
            <div className="flex items-center gap-1.5 text-[10px] text-muted">
              <span
                className={`inline-block size-1.5 ${isWorking ? "bg-accent animate-pulse" : "bg-border"}`}
              />
              <span>{isWorking ? opencode.status.type : "ready"}</span>
              {connection && (
                <span className="truncate">· {connection.baseUrl.replace(/^https?:\/\//, "")}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleNewSession}
            title="New Chat"
            className="text-muted-foreground hover:text-accent"
          >
            <PlusIcon className="size-5" />
          </button>
        </div>
      </div>

      {configBanner}
      {errorBanner}
      {latestTasks && <CollapsibleTasksBar tasks={latestTasks} />}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3">
        {opencode.messages.length === 0 ? (
          <EmptyState />
        ) : (
          <MessageList messages={opencode.messages} onFileClick={onFileClick} />
        )}
        <div ref={messagesEndRef} />
      </div>
      <div className="shrink-0 border-t border-border bg-background">
        {(opencode.currentForms.length > 0 || opencode.permissions.length > 0) && (
          <div className="max-h-[40vh] overflow-y-auto px-4 py-3 space-y-3">
            {opencode.currentForms.map((form) => (
              <FormDisplay
                key={form.id}
                form={form}
                onReply={opencode.answerForm}
                onCancel={opencode.cancelForm}
              />
            ))}
            {opencode.permissions.map((permission) => (
              <PermissionDisplay
                key={permission.id}
                permission={permission}
                onAnswer={opencode.answerPermission}
              />
            ))}
          </div>
        )}
        <div className="p-3">
          <InputArea
            input={input}
            setInput={setInput}
            attachedFiles={attachedFiles}
            setAttachedFiles={setAttachedFiles}
            onSend={handleSend}
            onAbort={opencode.abort}
            isWorking={isWorking}
            agents={opencode.agents}
            providers={opencode.providers}
            selectedAgent={opencode.selectedAgent}
            selectedModel={opencode.selectedModel}
            onSelectAgent={opencode.setSelectedAgent}
            onSelectModel={opencode.setSelectedModel}
          />
        </div>
      </div>
    </div>
  );
});
