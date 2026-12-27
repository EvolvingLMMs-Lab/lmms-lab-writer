import { describe, expect, it } from "vitest";
import { isAbortError } from "./client";
import { getToolInfo } from "./types";

describe("OpenCode 2.x helpers", () => {
  it("reads edit tool paths from the v2 input shape", () => {
    const info = getToolInfo("edit", { filePath: "/paper/main.tex" });
    expect(info.title).toBe("Editing");
    expect(info.filePath).toBe("/paper/main.tex");
    expect(info.subtitle).toBe("main.tex");
  });

  it("recognizes abort errors without treating other errors as aborts", () => {
    const abort = new Error("cancelled");
    abort.name = "AbortError";
    expect(isAbortError(abort)).toBe(true);
    expect(isAbortError(new Error("network"))).toBe(false);
  });
});
