import { describe, expect, it, vi } from "vitest";
import { OpenCodeClient } from "./client";

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const urlOf = (input: RequestInfo | URL) => (input instanceof Request ? input.url : String(input));

describe("OpenCode 2.x client pagination", () => {
  it("uses cursor without order and includes pending inbox users", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(urlOf(input));
      if (url.pathname === "/api/session/ses_1/message") {
        if (url.searchParams.has("cursor")) {
          return jsonResponse({
            data: [
              {
                id: "msg_assistant",
                time: { created: 2 },
                type: "assistant",
                agent: "build",
                model: { id: "model", providerID: "provider" },
                content: [{ type: "text", text: "response" }],
              },
            ],
            cursor: { next: null },
          });
        }
        return jsonResponse({
          data: [{ id: "msg_user", time: { created: 1 }, type: "user", text: "hello" }],
          cursor: { next: "cursor-1" },
        });
      }
      if (url.pathname === "/api/session/ses_1/inbox") {
        return jsonResponse({
          data: [
            {
              id: "msg_pending",
              sessionID: "ses_1",
              time: { created: 3 },
              type: "user",
              payload: { text: "pending" },
              delivery: "queue",
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const client = new OpenCodeClient({
      baseUrl: "http://opencode.test",
      directory: "/project",
      fetch: fetchMock,
    });
    const messages = await client.getMessages("ses_1");

    expect(messages.map((message) => message.type)).toEqual(["user", "assistant", "user"]);
    expect(messages[2]).toMatchObject({ text: "pending" });

    const messageRequests = fetchMock.mock.calls
      .map(([input]) => urlOf(input))
      .filter((value) => value.includes("/api/session/ses_1/message?"));
    expect(messageRequests).toHaveLength(2);
    expect(messageRequests[1]).toContain("cursor=cursor-1");
    expect(messageRequests[1]).not.toContain("order=");
  });
});
