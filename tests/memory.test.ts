import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point the local store at a throwaway file before anything loads it.
const dir = mkdtempSync(path.join(tmpdir(), "mindmahp-"));
process.env.MINDMAHP_DATA_FILE = path.join(dir, "mind.json");

const { upsertNode, recall, buildMemoryContext, link } = await import("@/lib/mind/service");
const { getStore } = await import("@/lib/mind/store");
const { createMindTools } = await import("@/lib/ai/tools");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const exec = <T>(t: { execute?: unknown }, input: unknown) =>
  (t.execute as (i: unknown, o: unknown) => Promise<T>)(input, { toolCallId: "t", messages: [] });

describe("mind service (local store)", () => {
  beforeAll(async () => {
    const store = await getStore();
    expect(store.kind).toBe("local");
  });

  it("creates, then merges nodes with the same label (case-insensitive)", async () => {
    const a = await upsertNode({ label: "Rust", summary: "A systems language", tags: ["lang"], importance: 2 });
    expect(a.change.status).toBe("created");
    const b = await upsertNode({ label: "rust", summary: "", tags: ["fast"], importance: 4 });
    expect(b.change.status).toBe("updated");
    expect(b.node.id).toBe(a.node.id);
    expect(b.node.summary).toBe("A systems language");
    expect(b.node.tags).toEqual(["lang", "fast"]);
    expect(b.node.importance).toBe(4);
  });

  it("recalls by keyword and tracks access", async () => {
    const hits = await recall("systems language");
    expect(hits[0]?.label).toBe("Rust");
    await new Promise((r) => setTimeout(r, 20));
    const store = await getStore();
    expect((await store.getNode(hits[0].id))?.accessCount).toBeGreaterThan(0);
  });

  it("dedupes links with the same relation and cascades on delete", async () => {
    const store = await getStore();
    const { node: user } = await upsertNode({ label: "User", kind: "person" });
    const rust = (await store.findNodeByLabel("Rust"))!;
    const e1 = await link(user.id, rust.id, "likes");
    const e2 = await link(user.id, rust.id, "likes");
    expect(e2.id).toBe(e1.id);
    const ctx = await buildMemoryContext("rust");
    expect(ctx.text).toContain("**Rust**");
    expect(ctx.text).toContain("User likes → this");
    await store.deleteNode(rust.id);
    const g = await store.getGraph();
    expect(g.edges.find((e) => e.id === e1.id)).toBeUndefined();
  });
});

describe("agent tools", () => {
  const tools = createMindTools();

  it("remember creates nodes and links, auto-creating unknown link targets", async () => {
    const out = await exec<{ nodes: Array<{ label: string; status: string }>; links: unknown[] }>(tools.remember, {
      nodes: [{ label: "Mia", summary: "User's sister", kind: "person" }],
      links: [
        { from: "User", relation: "sibling_of", to: "Mia" },
        { from: "Mia", relation: "lives_in", to: "Berlin" },
      ],
    });
    expect(out.links).toHaveLength(2);
    expect(out.nodes.map((n) => n.label).sort()).toEqual(["Berlin", "Mia"]);
  });

  it("explore walks the neighbourhood", async () => {
    const out = await exec<{ nodes: Array<{ label: string }> }>(tools.explore, { label: "Mia", depth: 1 });
    expect(out.nodes.map((n) => n.label).sort()).toEqual(["Berlin", "Mia", "User"]);
  });

  it("updateMemory renames and forget deletes", async () => {
    await exec(tools.updateMemory, { label: "Berlin", newLabel: "Berlin, Germany", kind: "place" });
    const store = await getStore();
    expect(await store.findNodeByLabel("Berlin, Germany")).not.toBeNull();
    const out = await exec<{ forgotten: { label: string } }>(tools.forget, { label: "Berlin, Germany" });
    expect(out.forgotten.label).toBe("Berlin, Germany");
    expect(await store.findNodeByLabel("Berlin, Germany")).toBeNull();
  });

  it("returns a helpful error for unknown nodes", async () => {
    const out = await exec<{ error: string }>(tools.explore, { label: "Nobody", depth: 1 });
    expect(out.error).toMatch(/No node called/);
  });
});

describe("POST /api/chat (demo model, end to end)", () => {
  it("streams a reply, runs the remember tool, and saves the conversation", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(
      new Request("http://test/api/chat", {
        method: "POST",
        body: JSON.stringify({
          id: "test-chat",
          messages: [
            { id: "u1", role: "user", parts: [{ type: "text", text: "I love sci-fi novels" }] },
          ],
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('"toolName":"remember"');
    expect(body).toContain("Noted!");
    expect(body).toContain('"recalled"');

    const store = await getStore();
    expect(await store.findNodeByLabel("Sci-fi novels")).not.toBeNull();
    // onEnd persistence runs after the stream closes.
    await new Promise((r) => setTimeout(r, 50));
    const convo = await store.getConversation("test-chat");
    expect(convo?.title).toBe("I love sci-fi novels");
    expect(convo?.messages).toHaveLength(2);
  });

  it("rejects invalid bodies with 400", async () => {
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(new Request("http://test/api/chat", { method: "POST", body: "{}" }));
    expect(res.status).toBe(400);
  });

  it("clears memories and links but keeps a copy, thoughts and chats", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const store = await getStore();
    const a = await upsertNode({ label: "Reset A", summary: "x", tags: [], importance: 2 });
    const b = await upsertNode({ label: "Reset B", summary: "y", tags: [], importance: 2 });
    await link(a.node.id, b.node.id, "relates_to");
    await store.saveConversation("c-reset", "Keep me", [{ id: "m1", role: "user", parts: [] }]);
    const before = await store.getGraph();
    const r = await store.resetMemories();
    expect(r).toEqual({ memories: before.nodes.length, links: before.edges.length });
    expect(await store.getGraph()).toEqual({ nodes: [], edges: [] });
    expect(await store.getConversation("c-reset")).not.toBeNull();
    const copies = readdirSync(path.join(dir, "memory-resets"));
    expect(copies).toHaveLength(1);
    const copy = JSON.parse(readFileSync(path.join(dir, "memory-resets", copies[0]), "utf8"));
    expect(copy.nodes).toHaveLength(before.nodes.length);
  });
});
