import type {
  OpenCodeEvent,
  OpenCodeClient as SdkClient,
  SessionInboxUser,
  SessionInfo,
  SessionMessageInfo,
  SessionStatus,
} from "@opencode/client";
import { OpenCode } from "@opencode/client";
import type { CurrentForm, Message, Permission } from "./types";

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export type OpenCodeClientOptions = {
  baseUrl: string;
  authorization?: string;
  fetch?: typeof globalThis.fetch;
  directory?: string;
  onEvent?: (event: OpenCodeEvent) => void;
  onError?: (error: Error) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
};

export type OpenCodeStore = {
  connected: boolean;
  sessions: Map<string, SessionInfo>;
  messages: Map<string, Message[]>;
  status: Map<string, SessionStatus>;
};

type ChatOptions = {
  agent?: string;
  model?: { providerID: string; modelID: string; variant?: string };
  files?: { url: string; mime: string; filename?: string }[];
};

const REQUEST_TIMEOUT_MS = 5000;
const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));
const isChatMessage = (message: SessionMessageInfo): message is Message =>
  message.type === "user" || message.type === "assistant";

const inboxUserToMessage = (item: SessionInboxUser): Message => ({
  id: item.id,
  time: item.time,
  type: "user",
  text: item.payload.text,
  files: item.payload.files,
  metadata: item.payload.metadata,
});

export class OpenCodeClient {
  private client: SdkClient;
  private directory?: string;
  private options: OpenCodeClientOptions;
  private abortController: AbortController | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private manuallyDisconnected = false;

  public store: OpenCodeStore = {
    connected: false,
    sessions: new Map(),
    messages: new Map(),
    status: new Map(),
  };

  constructor(options: OpenCodeClientOptions) {
    this.options = options;
    this.directory = options.directory;
    this.client = OpenCode.make({
      baseUrl: options.baseUrl.replace(/\/$/, ""),
      fetch: options.fetch,
      headers: options.authorization ? { authorization: options.authorization } : undefined,
    });
  }

  connect(): void {
    if (this.abortController && !this.abortController.signal.aborted) return;
    this.manuallyDisconnected = false;
    const controller = new AbortController();
    this.abortController = controller;
    void this.run(controller.signal);
  }

  disconnect(): void {
    this.manuallyDisconnected = true;
    this.abortController?.abort();
    this.abortController = null;
    if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
    this.reconnectTimeout = null;
    this.store.connected = false;
  }

  private async run(signal: AbortSignal): Promise<void> {
    try {
      const ready = await this.waitForApiReady(5, 500);
      if (!ready || signal.aborted) throw new Error("OpenCode API did not become ready");
      this.store.connected = true;
      this.reconnectAttempts = 0;
      this.options.onConnect?.();
      for await (const event of this.client.event.subscribe({ signal })) {
        if (signal.aborted) break;
        this.handleEvent(event);
        this.options.onEvent?.(event);
      }
      if (!signal.aborted) throw new Error("OpenCode event stream ended");
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return;
      this.store.connected = false;
      this.options.onDisconnect?.();
      this.options.onError?.(asError(error));
      this.scheduleReconnect();
    } finally {
      if (this.abortController?.signal === signal) this.abortController = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyDisconnected) return;
    if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
    if (this.reconnectAttempts >= 10) {
      this.options.onError?.(new Error("Max reconnection attempts reached"));
      return;
    }
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 10000);
    this.reconnectAttempts += 1;
    this.reconnectTimeout = setTimeout(() => this.connect(), delay);
  }

  private handleEvent(event: OpenCodeEvent): void {
    if (event.type === "session.status") {
      this.store.status.set(event.data.sessionID, event.data.status);
    }
    if (event.type === "session.deleted") {
      this.store.sessions.delete(event.data.sessionID);
      this.store.messages.delete(event.data.sessionID);
      this.store.status.delete(event.data.sessionID);
    }
  }

  async waitForApiReady(maxRetries = 5, initialDelay = 500): Promise<boolean> {
    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      try {
        await this.client.server.info({ signal: AbortSignal.timeout(2000) });
        return true;
      } catch {
        // The server may still be starting.
      }
      if (attempt + 1 < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, initialDelay * 2 ** attempt));
      }
    }
    return false;
  }

  private location() {
    return this.directory ? { directory: this.directory } : undefined;
  }

  async listSessions(): Promise<SessionInfo[]> {
    const sessions: SessionInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.client.session.list(
        cursor
          ? { cursor }
          : { directory: this.directory, parentID: null, order: "desc", limit: 100 },
        { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      );
      sessions.push(...page.data);
      cursor = page.cursor.next ?? undefined;
    } while (cursor && sessions.length < 1000);
    this.store.sessions = new Map(sessions.map((session) => [session.id, session]));
    return sessions;
  }

  async getSession(sessionID: string): Promise<SessionInfo> {
    const session = await this.client.session.get(
      { sessionID },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    this.store.sessions.set(session.id, session);
    return session;
  }

  async createSession(): Promise<SessionInfo> {
    const session = await this.client.session.create(
      { location: this.location() },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    this.store.sessions.set(session.id, session);
    return session;
  }

  async deleteSession(sessionID: string): Promise<void> {
    await this.client.session.remove({ sessionID });
    this.store.sessions.delete(sessionID);
    this.store.messages.delete(sessionID);
    this.store.status.delete(sessionID);
  }

  async getMessages(sessionID: string, signal?: AbortSignal): Promise<Message[]> {
    const items: SessionMessageInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.client.message.list(
        cursor ? { sessionID, cursor } : { sessionID, order: "asc", limit: 200 },
        { signal: signal ?? AbortSignal.timeout(5000) },
      );
      items.push(...page.data);
      cursor = page.cursor.next ?? undefined;
    } while (cursor && items.length < 2000);
    const messages = items.filter(isChatMessage);
    let pendingUsers: Message[] = [];
    try {
      const inbox = await this.client.session.inbox.list(
        { sessionID },
        { signal: AbortSignal.timeout(3000) },
      );
      const deliveredIDs = new Set(messages.map((message) => message.id));
      pendingUsers = inbox
        .filter((item): item is SessionInboxUser => item.type === "user")
        .filter((item) => !deliveredIDs.has(item.id))
        .map(inboxUserToMessage);
    } catch {
      // The inbox is optional; delivered messages are still useful without it.
    }
    const combined = [...pendingUsers, ...messages].sort(
      (left, right) => left.time.created - right.time.created,
    );
    this.store.messages.set(sessionID, combined);
    return combined;
  }

  async getForms(sessionID: string): Promise<CurrentForm[]> {
    const forms = await this.client.session.form.list(
      { sessionID },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    return Promise.all(
      forms.map((form) =>
        this.client.session.form.get(
          { sessionID, formID: form.id },
          { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
        ),
      ),
    );
  }

  async getPermissions(sessionID: string): Promise<Permission[]> {
    return this.client.permission.list(
      { sessionID },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
  }

  async getSessionStatus(sessionID: string): Promise<SessionStatus> {
    const stored = this.store.status.get(sessionID);
    if (stored?.type === "retry") return stored;
    const active = await this.client.session.active({ signal: AbortSignal.timeout(3000) });
    return active[sessionID] ? { type: "busy" } : { type: "idle" };
  }

  async getAgents() {
    const result = await this.client.agent.list(
      { location: this.location() },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    return result.data
      .filter((agent) => !agent.hidden && (agent.mode === "primary" || agent.mode === "all"))
      .map((agent) => ({ id: agent.id, name: agent.name, description: agent.description }));
  }

  async getProviders() {
    const location = this.location();
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const [modelResult, providerResult] = await Promise.all([
      this.client.model.list({ location, types: ["chat"] }, { signal }),
      this.client.provider.list({ location }, { signal }),
    ]);
    const providers = new Map(
      providerResult.data.map((provider) => [provider.id, provider] as const),
    );
    const grouped = new Map<
      string,
      {
        id: string;
        name: string;
        models: { id: string; name: string; variant?: string; variants: { id: string }[] }[];
      }
    >();
    for (const model of modelResult.data) {
      if (!model.enabled) continue;
      const provider = providers.get(model.providerID);
      if (provider?.activation === "disabled") continue;
      const group = grouped.get(model.providerID) ?? {
        id: model.providerID,
        name: provider?.name ?? model.providerID,
        models: [],
      };
      group.models.push({
        id: model.id,
        name: model.name,
        variant: model.experimental?.defaultVariant,
        variants: model.variants.map((variant) => ({ id: variant.id })),
      });
      grouped.set(model.providerID, group);
    }
    return Array.from(grouped.values());
  }

  async chat(sessionID: string, content: string, options?: ChatOptions): Promise<void> {
    if (options?.agent) {
      await this.client.session.switchAgent({ sessionID, agent: options.agent });
    }
    if (options?.model) {
      await this.client.session.switchModel({
        sessionID,
        model: {
          providerID: options.model.providerID,
          id: options.model.modelID,
          variant: options.model.variant,
        },
      });
    }
    await this.client.session.prompt({
      sessionID,
      text: content,
      files: options?.files?.map((file) => ({ uri: file.url, name: file.filename })),
    });
  }

  async abort(sessionID: string): Promise<void> {
    await this.client.session.interrupt({ sessionID });
  }

  async answerForm(
    sessionID: string,
    formID: string,
    answer: Record<string, string | number | boolean | string[]>,
  ): Promise<void> {
    await this.client.session.form.reply(
      { sessionID, formID, answer },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
  }

  async cancelForm(sessionID: string, formID: string): Promise<void> {
    await this.client.session.form.cancel(
      { sessionID, formID },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
  }

  async answerPermission(
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
  ): Promise<void> {
    await this.client.permission.reply(
      { sessionID, requestID, decision },
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
  }
}

export function createOpenCodeClient(options: OpenCodeClientOptions): OpenCodeClient {
  return new OpenCodeClient(options);
}
