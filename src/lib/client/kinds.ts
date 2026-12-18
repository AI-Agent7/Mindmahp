import type { NodeKind } from "@/lib/mind/types";

export const KIND_STYLE: Record<NodeKind, { color: string; label: string }> = {
  person: { color: "#f472b6", label: "Person" },
  project: { color: "#4fd8f0", label: "Project" },
  concept: { color: "#8b7cff", label: "Concept" },
  idea: { color: "#c084fc", label: "Idea" },
  fact: { color: "#a3e635", label: "Fact" },
  preference: { color: "#fbbf24", label: "Preference" },
  event: { color: "#fb7185", label: "Event" },
  task: { color: "#34d399", label: "Task" },
  place: { color: "#60a5fa", label: "Place" },
  resource: { color: "#94a3b8", label: "Resource" },
};
