"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createOpenCodeClient, isAbortError, type OpenCodeClient } from "./client";
import type {
  CurrentForm,
  Message,
  OpenCodeConnection,
  Permission,
  SessionInfo,
  SessionStatus,
} from "./types";

export type Agent = { id: string; name: string; description?: string };
export type Model = {
  id: string;
  name: string;
  variant?: string;
  variants: { id: string }[];
};
export type Provider = { id: string; name: string; models: Model[] };
export type SelectedModel = { providerId: string; modelId: string; variant?: string };

export type UseOpenCodeOptions = {
  connection?: OpenCodeConnection | null;
  directory?: string;
  autoConnect?: boolean;
};

export type UseOpenCodeReturn = {
  connected: boolean;
  connecting: boolean;
  configLoading: boolean;
  error: string | null;
  maxReconnectFailed: boolean;
  sessions: SessionInfo[];
  currentSession: SessionInfo | null;
  currentSessionId: string | null;
  messages: Message[];
  status: SessionStatus;
  currentForms: CurrentForm[];
  permissions: Permission[];
  agents: Agent[];
  providers: Provider[];
  selectedAgent: string | null;
  selectedModel: SelectedModel | null;
  connect: () => void;
  disconnect: () => void;
  createSession: () => Promise<SessionInfo | null>;
  selectSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  sendMessage: (
    content: string,
    files?: { url: string; mime: string; filename?: string }[],
  ) => Promise<void>;
  answerForm: (
    formID: string,
    answer: Record<string, string | number | boolean | string[]>,
  ) => Promise<void>;
  cancelForm: (formID: string) => Promise<void>;
  answerPermission: (requestID: string, decision: "once" | "always" | "reject") => Promise<void>;
  abort: () => Promise<void>;
  resetReconnectState: () => void;
  reload: () => Promise<void>;
  setSelectedAgent: (agentId: string | null) => void;
  setSelectedModel: (model: SelectedModel | null) => void;
};

const STORAGE_KEY_AGENT = "opencode-selected-agent";
const STORAGE_KEY_MODEL = "opencode-selected-model";
const PREFERRED_PROVIDERS = ["anthropic", "openai", "openrouter", "azure", "aws-bedrock", "google"];
const CONFIG_RETRIES = 3;
const CONFIG_RETRY_DELAY_MS = 500;

export function useOpenCode(options: UseOpenCodeOptions = {}): UseOpenCodeReturn {
  const { connection, directory, autoConnect = false } = options;
  const baseUrl = connection?.baseUrl;
  const authorization = connection?.authorization;
  const clientRef = useRef<OpenCodeClient | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [configLoading, setConfigLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [maxReconnectFailed, setMaxReconnectFailed] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<SessionStatus>({ type: "idle" });
  const [currentForms, setCurrentForms] = useState<CurrentForm[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(null);
  const currentSessionIdRef = useRef<string | null>(null);
  currentSessionIdRef.current = currentSessionId;
  const selectedAgentRef = useRef<string | null>(null);
  selectedAgentRef.current = selectedAgent;
  const selectedModelRef = useRef<SelectedModel | null>(null);
  selectedModelRef.current = selectedModel;
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshInFlightRef = useRef(false);
  const refreshPendingRef = useRef<string | null>(null);
  const sessionRequestRef = useRef(0);
  const selectSessionRef = useRef<(sessionId: string) => void>(() => {});
  const loadSessionsRef = useRef<() => void>(() => {});
  const initializeRef = useRef<() => void>(() => {});

  const loadConfig = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    let agentList: Agent[] = [];
    let providerList: Provider[] = [];
    let lastError: unknown;

    for (let attempt = 0; attempt < CONFIG_RETRIES; attempt += 1) {
      try {
        [agentList, providerList] = await Promise.all([
          client.getAgents(),
          client.getProviders(),
        ]);

        // OpenCode can report an empty configuration briefly while it is
        // starting for the first time. Do not render empty selectors yet.
        if (
          (agentList.length === 0 || providerList.length === 0) &&
          attempt + 1 < CONFIG_RETRIES
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, CONFIG_RETRY_DELAY_MS * (attempt + 1)),
          );
          continue;
        }
        break;
      } catch (cause) {
        lastError = cause;
        if (attempt + 1 < CONFIG_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, CONFIG_RETRY_DELAY_MS * (attempt + 1)),
          );
        }
      }
    }

    if (lastError && agentList.length === 0 && providerList.length === 0) {
      if (!isAbortError(lastError)) {
        setError(
          lastError instanceof Error ? lastError.message : "Failed to load OpenCode configuration",
        );
      }
      return;
    }

    setAgents(agentList);
    setProviders(providerList);

    // A selected session owns its agent/model preferences. Do not overwrite them
    // when configuration finishes loading after the session.
    if (currentSessionIdRef.current) return;

    let savedAgent: string | null = null;
    let savedModel: SelectedModel | null = null;
    try {
      savedAgent = localStorage.getItem(STORAGE_KEY_AGENT);
      const rawModel = localStorage.getItem(STORAGE_KEY_MODEL);
      if (rawModel) savedModel = JSON.parse(rawModel) as SelectedModel;
    } catch {
      // Ignore invalid or unavailable storage.
    }

    if (!selectedAgentRef.current) {
      const agent =
        savedAgent && agentList.some((item) => item.id === savedAgent)
          ? savedAgent
          : agentList[0]?.id;
      setSelectedAgent(agent ?? null);
    }
    if (!selectedModelRef.current) {
      const validSaved =
        savedModel &&
        providerList.some((provider) =>
          provider.models.some(
            (model) => model.id === savedModel?.modelId && provider.id === savedModel?.providerId,
          ),
        );
      if (validSaved) {
        setSelectedModel(savedModel);
      } else {
        let chosen: { provider: Provider; model: Model } | undefined;
        for (const preferred of PREFERRED_PROVIDERS) {
          const provider = providerList.find((item) => item.id.toLowerCase().includes(preferred));
          const model = provider?.models[0];
          if (provider && model) {
            chosen = { provider, model };
            break;
          }
        }
        if (!chosen) {
          const provider = providerList.find((item) => item.models.length > 0);
          const model = provider?.models[0];
          if (provider && model) chosen = { provider, model };
        }
        if (chosen) {
          setSelectedModel({
            providerId: chosen.provider.id,
            modelId: chosen.model.id,
            variant: chosen.model.variant,
          });
        }
      }
    }
  }, []);

  const selectSession = useCallback(async (sessionId: string) => {
    const client = clientRef.current;
    if (!client) return;
    const requestID = ++sessionRequestRef.current;
    currentSessionIdRef.current = sessionId;
    setCurrentSessionId(sessionId);
    try {
      const nextMessages = await client.getMessages(sessionId);
      if (requestID !== sessionRequestRef.current || currentSessionIdRef.current !== sessionId)
        return;
      setMessages(nextMessages);

      const [forms, nextPermissions, nextStatus, session] = await Promise.all([
        client.getForms(sessionId).catch(() => []),
        client.getPermissions(sessionId).catch(() => []),
        client.getSessionStatus(sessionId),
        client.store.sessions.get(sessionId) ?? client.getSession(sessionId),
      ]);
      if (requestID !== sessionRequestRef.current || currentSessionIdRef.current !== sessionId)
        return;
      setCurrentForms(
        forms.filter(
          (form) => form.state.status === "pending" && form.metadata?.kind === "question",
        ),
      );
      setPermissions(nextPermissions);
      setStatus(nextStatus);
      if (session.agent) setSelectedAgent(session.agent);
      if (session.model) {
        setSelectedModel({
          providerId: session.model.providerID,
          modelId: session.model.id,
          variant: session.model.variant,
        });
      }
    } catch (cause) {
      if (requestID === sessionRequestRef.current && !isAbortError(cause)) {
        setError(cause instanceof Error ? cause.message : "Failed to load session");
        setStatus({ type: "idle" });
      }
    }
  }, []);

  const loadSessions = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const list = await client.listSessions();
      setSessions(list);
      const selected = currentSessionIdRef.current ?? list[0]?.id;
      if (selected) await selectSession(selected);
    } catch (cause) {
      if (!isAbortError(cause))
        setError(cause instanceof Error ? cause.message : "Failed to load sessions");
    }
  }, [selectSession]);

  const initialize = useCallback(async () => {
    setConfigLoading(true);
    try {
      // Load sessions first so a session's saved agent/model preferences are
      // available before configuration defaults are applied.
      await loadSessions();
      await loadConfig();
    } finally {
      setConfigLoading(false);
    }
  }, [loadSessions, loadConfig]);

  const reload = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      await initialize();
    } finally {
      setConnecting(false);
    }
  }, [initialize]);

  selectSessionRef.current = (sessionId) => {
    if (refreshInFlightRef.current) {
      refreshPendingRef.current = sessionId;
      return;
    }
    refreshInFlightRef.current = true;
    void selectSession(sessionId).finally(() => {
      refreshInFlightRef.current = false;
      const pendingSessionId = refreshPendingRef.current;
      refreshPendingRef.current = null;
      if (pendingSessionId) selectSessionRef.current(pendingSessionId);
    });
  };
  loadSessionsRef.current = () => {
    void loadSessions();
  };
  initializeRef.current = () => {
    void initialize();
  };

  useEffect(() => {
    if (!baseUrl || !authorization) {
      clientRef.current?.disconnect();
      clientRef.current = null;
      currentSessionIdRef.current = null;
      selectedAgentRef.current = null;
      selectedModelRef.current = null;
      setCurrentSessionId(null);
      setSelectedAgent(null);
      setSelectedModel(null);
      setConnected(false);
      setSessions([]);
      setMessages([]);
      setCurrentForms([]);
      setPermissions([]);
      return;
    }
    currentSessionIdRef.current = null;
    selectedAgentRef.current = null;
    selectedModelRef.current = null;
    setCurrentSessionId(null);
    setSelectedAgent(null);
    setSelectedModel(null);
    setConnected(false);
    setConnecting(false);
    setSessions([]);
    setMessages([]);
    setCurrentForms([]);
    setPermissions([]);
    const client = createOpenCodeClient({
      baseUrl,
      authorization,
      directory,
      onConnect: () => {
        setConnected(true);
        setConnecting(false);
        setError(null);
        setMaxReconnectFailed(false);
        initializeRef.current();
      },
      onDisconnect: () => {
        setConnected(false);
        setConnecting(false);
      },
      onError: (cause) => {
        setError(cause.message);
        setConnecting(false);
        if (cause.message.includes("Max reconnection attempts")) setMaxReconnectFailed(true);
      },
      onEvent: (event) => {
        const data: unknown = event.data;
        const sessionID =
          event.type === "form.created"
            ? event.data.form.sessionID
            : typeof data === "object" && data !== null && "sessionID" in data
              ? String((data as { sessionID: unknown }).sessionID)
              : undefined;
        if (
          event.type === "session.execution.started" &&
          sessionID === currentSessionIdRef.current
        ) {
          setStatus({ type: "busy" });
        }
        if (
          (event.type === "session.execution.succeeded" ||
            event.type === "session.execution.failed" ||
            event.type === "session.execution.interrupted") &&
          sessionID === currentSessionIdRef.current
        ) {
          setStatus({ type: "idle" });
        }
        if (event.type === "session.status" && sessionID === currentSessionIdRef.current) {
          setStatus(event.data.status);
        }
        if (event.type === "session.deleted" && sessionID === currentSessionIdRef.current) {
          currentSessionIdRef.current = null;
          setCurrentSessionId(null);
          setMessages([]);
          setCurrentForms([]);
          setPermissions([]);
        }
        if (
          sessionID &&
          sessionID === currentSessionIdRef.current &&
          (event.type.startsWith("session.") ||
            event.type.startsWith("form.") ||
            event.type.startsWith("permission."))
        ) {
          if (refreshTimeoutRef.current) clearTimeout(refreshTimeoutRef.current);
          refreshTimeoutRef.current = setTimeout(() => selectSessionRef.current(sessionID), 150);
        }
        if (
          event.type === "session.created" ||
          event.type === "session.deleted" ||
          event.type === "session.metadata.updated" ||
          event.type === "session.renamed"
        ) {
          loadSessionsRef.current();
        }
      },
    });
    clientRef.current = client;
    return () => {
      if (refreshTimeoutRef.current) clearTimeout(refreshTimeoutRef.current);
      client.disconnect();
      clientRef.current = null;
    };
  }, [baseUrl, authorization, directory]);

  useEffect(() => {
    if (autoConnect && baseUrl && authorization && !connected && !connecting) {
      setConnecting(true);
      clientRef.current?.connect();
    }
  }, [autoConnect, connected, connecting, baseUrl, authorization]);

  useEffect(() => {
    if (!connected || !currentSessionId || status.type !== "busy") return;
    const interval = setInterval(() => {
      const sessionId = currentSessionIdRef.current;
      if (sessionId) selectSessionRef.current(sessionId);
    }, 1000);
    return () => clearInterval(interval);
  }, [connected, currentSessionId, status.type]);

  const connect = useCallback(() => {
    if (!clientRef.current || connected || connecting) return;
    setConnecting(true);
    setError(null);
    clientRef.current.connect();
  }, [connected, connecting]);

  const disconnect = useCallback(() => {
    clientRef.current?.disconnect();
    setConnected(false);
    setConnecting(false);
  }, []);

  const createSession = useCallback(async (): Promise<SessionInfo | null> => {
    const client = clientRef.current;
    if (!client || !connected) return null;
    try {
      const session = await client.createSession();
      currentSessionIdRef.current = session.id;
      setCurrentSessionId(session.id);
      setSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]);
      await selectSession(session.id);
      return session;
    } catch (cause) {
      if (!isAbortError(cause))
        setError(cause instanceof Error ? cause.message : "Failed to create session");
      return null;
    }
  }, [connected, selectSession]);

  const deleteSession = useCallback(
    async (sessionId: string) => {
      const client = clientRef.current;
      if (!client || !connected) return;
      try {
        await client.deleteSession(sessionId);
        if (currentSessionIdRef.current === sessionId) {
          currentSessionIdRef.current = null;
          setCurrentSessionId(null);
          setMessages([]);
          setCurrentForms([]);
          setPermissions([]);
        }
        await loadSessions();
      } catch (cause) {
        if (!isAbortError(cause))
          setError(cause instanceof Error ? cause.message : "Failed to delete session");
      }
    },
    [connected, loadSessions],
  );

  const sendMessage = useCallback(
    async (content: string, files?: { url: string; mime: string; filename?: string }[]) => {
      const client = clientRef.current;
      const sessionId = currentSessionIdRef.current;
      if (!client || !connected || !sessionId) return;
      setError(null);
      setStatus({ type: "busy" });
      try {
        await client.chat(sessionId, content, {
          agent:
            selectedAgent && agents.some((agent) => agent.id === selectedAgent)
              ? selectedAgent
              : agents[0]?.id,
          model: selectedModel
            ? {
                providerID: selectedModel.providerId,
                modelID: selectedModel.modelId,
                variant: selectedModel.variant,
              }
            : undefined,
          files,
        });
        selectSessionRef.current(sessionId);
        setTimeout(() => selectSessionRef.current(sessionId), 300);
      } catch (cause) {
        if (isAbortError(cause)) {
          setStatus({ type: "idle" });
          return;
        }
        setStatus({ type: "idle" });
        setError(cause instanceof Error ? cause.message : "Failed to send message");
      }
    },
    [connected, selectedAgent, selectedModel, agents],
  );

  const abort = useCallback(async () => {
    const client = clientRef.current;
    const sessionId = currentSessionIdRef.current;
    if (!client || !connected || !sessionId) return;
    try {
      await client.abort(sessionId);
    } catch (cause) {
      if (!isAbortError(cause))
        setError(cause instanceof Error ? cause.message : "Failed to stop session");
    }
  }, [connected]);

  const answerForm = useCallback(
    async (formID: string, answer: Record<string, string | number | boolean | string[]>) => {
      const client = clientRef.current;
      const sessionId = currentSessionIdRef.current;
      if (!client || !connected || !sessionId) return;
      try {
        await client.answerForm(sessionId, formID, answer);
        setCurrentForms((current) => current.filter((form) => form.id !== formID));
      } catch (cause) {
        if (!isAbortError(cause))
          setError(cause instanceof Error ? cause.message : "Failed to answer form");
      }
    },
    [connected],
  );

  const cancelForm = useCallback(
    async (formID: string) => {
      const client = clientRef.current;
      const sessionId = currentSessionIdRef.current;
      if (!client || !connected || !sessionId) return;
      try {
        await client.cancelForm(sessionId, formID);
        setCurrentForms((current) => current.filter((form) => form.id !== formID));
      } catch (cause) {
        if (!isAbortError(cause))
          setError(cause instanceof Error ? cause.message : "Failed to dismiss question");
      }
    },
    [connected],
  );

  const answerPermission = useCallback(
    async (requestID: string, decision: "once" | "always" | "reject") => {
      const client = clientRef.current;
      const sessionId = currentSessionIdRef.current;
      if (!client || !connected || !sessionId) return;
      try {
        await client.answerPermission(sessionId, requestID, decision);
        setPermissions((current) => current.filter((permission) => permission.id !== requestID));
      } catch (cause) {
        if (!isAbortError(cause))
          setError(cause instanceof Error ? cause.message : "Failed to answer permission");
      }
    },
    [connected],
  );

  const resetReconnectState = useCallback(() => {
    setMaxReconnectFailed(false);
    setError(null);
  }, []);

  const handleSetSelectedAgent = useCallback((agentId: string | null) => {
    setSelectedAgent(agentId);
    try {
      if (agentId) localStorage.setItem(STORAGE_KEY_AGENT, agentId);
      else localStorage.removeItem(STORAGE_KEY_AGENT);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const handleSetSelectedModel = useCallback((model: SelectedModel | null) => {
    setSelectedModel(model);
    try {
      if (model) localStorage.setItem(STORAGE_KEY_MODEL, JSON.stringify(model));
      else localStorage.removeItem(STORAGE_KEY_MODEL);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const currentSession = currentSessionId
    ? (sessions.find((session) => session.id === currentSessionId) ?? null)
    : null;

  return {
    connected,
    connecting,
    configLoading,
    error,
    maxReconnectFailed,
    sessions,
    currentSession,
    currentSessionId,
    messages,
    status,
    currentForms,
    permissions,
    agents,
    providers,
    selectedAgent,
    selectedModel,
    connect,
    disconnect,
    createSession,
    selectSession,
    deleteSession,
    sendMessage,
    answerForm,
    cancelForm,
    answerPermission,
    abort,
    resetReconnectState,
    reload,
    setSelectedAgent: handleSetSelectedAgent,
    setSelectedModel: handleSetSelectedModel,
  };
}
