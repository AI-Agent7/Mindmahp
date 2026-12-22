"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Link2, Pin, PinOff, Trash2, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { KIND_STYLE } from "@/lib/client/kinds";
import { NODE_KINDS, type NodeKind } from "@/lib/mind/types";
import { useMind } from "./mind-provider";

function timeAgo(iso: string | null) {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function NodeInspector({ nodeId, onClose }: { nodeId: string; onClose: () => void }) {
  const { graph, refresh, focus } = useMind();
  const node = graph.nodes.find((n) => n.id === nodeId);

  const [label, setLabel] = useState(node?.label ?? "");
  const [summary, setSummary] = useState(node?.summary ?? "");
  const [kind, setKind] = useState<NodeKind>(node?.kind ?? "concept");
  const [importance, setImportance] = useState(node?.importance ?? 3);
  const [tags, setTags] = useState(node?.tags.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkTarget, setLinkTarget] = useState("");
  const [linkRelation, setLinkRelation] = useState("");

  const labelOf = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.label])), [graph.nodes]);
  const links = useMemo(
    () =>
      graph.edges
        .filter((e) => e.sourceId === nodeId || e.targetId === nodeId)
        .map((e) => ({
          id: e.id,
          outgoing: e.sourceId === nodeId,
          otherId: e.sourceId === nodeId ? e.targetId : e.sourceId,
          relation: e.relation.replace(/_/g, " "),
        })),
    [graph.edges, nodeId],
  );

  if (!node) return null;

  const parsedTags = tags
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const dirty =
    label.trim() !== node.label ||
    summary.trim() !== node.summary ||
    kind !== node.kind ||
    importance !== node.importance ||
    parsedTags.join() !== node.tags.join();

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(() =>
      api.updateNode(node.id, {
        label: label.trim(),
        summary: summary.trim(),
        kind,
        importance,
        tags: parsedTags,
      }),
    );

  const addLink = (e: React.FormEvent) => {
    e.preventDefault();
    const target = graph.nodes.find((n) => n.label.toLowerCase() === linkTarget.trim().toLowerCase());
    if (!target) return setError(`No node called "${linkTarget}"`);
    run(async () => {
      await api.createEdge({ sourceId: node.id, targetId: target.id, relation: linkRelation.trim() || "related_to" });
      setLinkTarget("");
      setLinkRelation("");
    });
  };

  const color = KIND_STYLE[node.kind].color;

  return (
    <aside
      className="absolute inset-y-3 right-3 z-10 border border-white/10 bg-ink-900/[0.97] backdrop-blur-xl flex w-[min(20rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/50 animate-fade-in"
      aria-label={`Details for ${node.label}`}
    >
      <div className="h-1 w-full" style={{ background: `linear-gradient(90deg, ${color}, transparent)` }} />
      <div className="flex items-start gap-2 px-4 pb-2 pt-3">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="Label"
          className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-base font-semibold text-white hover:bg-white/5 focus:bg-white/5 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => run(() => api.updateNode(node.id, { pinned: !node.pinned }))}
          title={node.pinned ? "Unpin (pinned nodes rank higher in recall)" : "Pin (ranks higher in recall)"}
          aria-label={node.pinned ? "Unpin node" : "Pin node"}
          className="grid size-7 place-items-center rounded-md text-ink-300 hover:bg-white/5 hover:text-white"
        >
          {node.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="grid size-7 place-items-center rounded-md text-ink-300 hover:bg-white/5 hover:text-white"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        <div className="flex items-center gap-3">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as NodeKind)}
            aria-label="Kind"
            className="h-7 rounded-md border border-white/10 bg-ink-900 px-2 text-xs text-ink-100 focus:outline-none"
          >
            {NODE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_STYLE[k].label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Importance">
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={importance === i}
                aria-label={`Importance ${i}`}
                onClick={() => setImportance(i)}
                className="size-3.5 rounded-full border transition"
                style={{
                  borderColor: color,
                  background: i <= importance ? color : "transparent",
                  opacity: i <= importance ? 1 : 0.45,
                }}
              />
            ))}
          </div>
        </div>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-400">Summary</span>
          <textarea
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={4}
            placeholder="What the bot knows about this…"
            className="w-full resize-y rounded-lg border border-white/10 bg-ink-900/80 px-2.5 py-2 text-sm leading-relaxed text-ink-100 placeholder:text-ink-500 focus:border-glow-violet/50 focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-400">Tags</span>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="comma, separated"
            className="h-8 w-full rounded-lg border border-white/10 bg-ink-900/80 px-2.5 text-sm text-ink-100 placeholder:text-ink-500 focus:border-glow-violet/50 focus:outline-none"
          />
        </label>

        {dirty && (
          <div className="flex gap-2 animate-fade-in">
            <button
              type="button"
              disabled={busy || !label.trim()}
              onClick={save}
              className="h-8 flex-1 rounded-lg bg-glow-violet text-xs font-semibold text-ink-950 hover:brightness-110 disabled:opacity-50"
            >
              Save changes
            </button>
            <button
              type="button"
              onClick={() => {
                setLabel(node.label);
                setSummary(node.summary);
                setKind(node.kind);
                setImportance(node.importance);
                setTags(node.tags.join(", "));
              }}
              className="h-8 rounded-lg px-3 text-xs text-ink-300 hover:bg-white/5"
            >
              Reset
            </button>
          </div>
        )}

        <div>
          <span className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-400">
            <Link2 className="size-3" /> Links ({links.length})
          </span>
          {links.length === 0 && <p className="text-xs text-ink-400">Not connected to anything yet.</p>}
          <ul className="space-y-1">
            {links.map((l) => (
              <li key={l.id} className="group flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-white/[0.03]">
                {!l.outgoing && (
                  <button type="button" onClick={() => focus(l.otherId)} className="truncate font-medium text-ink-100 hover:text-white hover:underline">
                    {labelOf.get(l.otherId)}
                  </button>
                )}
                <span className="shrink-0 italic text-ink-400">{l.relation}</span>
                <ArrowRight className="size-3 shrink-0 text-ink-500" />
                {l.outgoing ? (
                  <button type="button" onClick={() => focus(l.otherId)} className="truncate font-medium text-ink-100 hover:text-white hover:underline">
                    {labelOf.get(l.otherId)}
                  </button>
                ) : (
                  <span className="text-ink-400">this</span>
                )}
                <button
                  type="button"
                  onClick={() => run(() => api.deleteEdge(l.id))}
                  aria-label={`Remove link ${l.relation}`}
                  className="ml-auto grid size-5 shrink-0 place-items-center rounded text-ink-500 opacity-0 hover:text-rose-300 group-hover:opacity-100 focus:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={addLink} className="mt-2 flex gap-1.5">
            <input
              value={linkRelation}
              onChange={(e) => setLinkRelation(e.target.value)}
              placeholder="relation"
              aria-label="Relation"
              className="h-7 w-24 rounded-md border border-white/10 bg-ink-900/80 px-2 text-xs focus:outline-none"
            />
            <input
              value={linkTarget}
              onChange={(e) => setLinkTarget(e.target.value)}
              list="mind-node-labels"
              placeholder="to node…"
              aria-label="Link target"
              className="h-7 min-w-0 flex-1 rounded-md border border-white/10 bg-ink-900/80 px-2 text-xs focus:outline-none"
            />
            <datalist id="mind-node-labels">
              {graph.nodes.filter((n) => n.id !== nodeId).map((n) => (
                <option key={n.id} value={n.label} />
              ))}
            </datalist>
            <button type="submit" disabled={!linkTarget.trim() || busy} className="h-7 rounded-md bg-white/5 px-2 text-xs text-ink-200 hover:bg-white/10 disabled:opacity-40">
              Link
            </button>
          </form>
        </div>

        {error && <p className="rounded-md bg-rose-500/10 px-2 py-1.5 text-xs text-rose-300">{error}</p>}

        <dl className="grid grid-cols-2 gap-y-1 text-[11px] text-ink-400">
          <dt>Created</dt>
          <dd className="text-right text-ink-300">{timeAgo(node.createdAt)}</dd>
          <dt>Updated</dt>
          <dd className="text-right text-ink-300">{timeAgo(node.updatedAt)}</dd>
          <dt>Recalled</dt>
          <dd className="text-right text-ink-300">
            {node.accessCount}× · {timeAgo(node.lastAccessedAt)}
          </dd>
        </dl>
      </div>

      <div className="border-t border-white/5 p-3">
        {confirmDelete ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-xs text-ink-300">Forget this node and its links?</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(async () => { await api.deleteNode(node.id); onClose(); })}
              className="h-7 rounded-md bg-rose-500/90 px-2.5 text-xs font-medium text-white hover:bg-rose-500"
            >
              Forget
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="h-7 rounded-md px-2 text-xs text-ink-300 hover:bg-white/5">
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-ink-400 hover:text-rose-300"
          >
            <Trash2 className="size-3.5" /> Forget node
          </button>
        )}
      </div>
    </aside>
  );
}
