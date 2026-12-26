import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { restoreStripped, slimForRequest } from "@/lib/chat-media";

const photo = { type: "file" as const, mediaType: "image/jpeg", url: "data:image/jpeg;base64,AAAA", filename: "a.jpg" };
const msgs: UIMessage[] = [
  { id: "u1", role: "user", parts: [photo, { type: "text", text: "look" }] },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "nice" }] },
  { id: "u2", role: "user", parts: [photo, { type: "text", text: "and this" }] },
];

describe("chat media", () => {
  it("sends only the newest message's pictures", () => {
    const slim = slimForRequest(msgs);
    expect(slim[0].parts.some((p) => p.type === "file")).toBe(false);
    expect(slim[0].parts[0]).toMatchObject({ type: "text", text: "(a picture shared earlier)" });
    expect(slim[2].parts[0]).toEqual(photo);
  });

  it("puts the pictures back from the saved chat", () => {
    const back = restoreStripped(slimForRequest(msgs), msgs);
    expect(back).toEqual(msgs);
  });

  it("drops the placeholder when nothing was saved", () => {
    const back = restoreStripped(slimForRequest(msgs), [msgs[1]]);
    expect(back[0].parts).toEqual([{ type: "text", text: "look" }]);
  });
});
