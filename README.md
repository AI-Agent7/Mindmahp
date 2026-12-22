# Mindmahp

A personal chat bot with its own **living mindmap**. Everything you tell it becomes nodes and links in a graph it uses as long-term memory, and you can watch that graph grow, light up and rewire in real time next to the chat.

- **Chat** with any model on the [Vercel AI Gateway](https://vercel.com/ai-gateway) (Claude Sonnet 5.5 by default; switch in settings).
- **Mindmap memory** in Postgres (Supabase + pgvector). The bot decides what's worth remembering, links new facts to old ones, corrects itself, and forgets on request.
- **Hybrid recall**: semantic vectors + full-text + fuzzy label matching, fused with Reciprocal Rank Fusion. Relevant memories (and their links) are injected into every turn; the bot can also search and walk the graph on demand.
- **Interactive graph view**: force-directed map coloured by node kind. Nodes the bot just wrote glow; nodes it recalled shimmer. Click any node to edit, pin, link or delete it.
- **Make it yours**: name, model, custom instructions, auto-learning on/off. Optional web search (Tavily) and password protection.
- **Zero-config demo mode**: with no keys at all, it runs on a local JSON store and a scripted model that really calls the memory tools, so you can try the whole flow offline.

## Quick start

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000. Without keys you'll see **Demo mode** and **Local memory** badges.

To talk to a real model, add a key to `.env.local` (see [`.env.example`](.env.example)):

```bash
AI_GATEWAY_API_KEY=...            # or: vercel link && vercel env pull .env.local
```

To store memory in Supabase instead of `.data/mind.json`:

```bash
GOOGLE_GENERATIVE_AI_API_KEY=... # free Gemini key; when set, used instead of AI Gateway
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...     # server-only; never expose to the browser
# or: SUPABASE_PUBLISHABLE_KEY + MINDMAHP_DB_SECRET (RLS checks the secret header;
# see supabase/migrations/20261222000000_shared_secret_access.sql)
```

and apply [`supabase/migrations`](supabase/migrations) to the project (already applied to the `mindmahp` project).

## How the memory works

| Piece | Where |
| --- | --- |
| Schema: `nodes`, `edges`, `conversations`, `settings`; RLS on, server-only access | `supabase/migrations/` |
| Hybrid search SQL function `search_nodes` (vector + FTS + trigram, RRF) | same migration |
| Store interface with Supabase and local-file implementations | `src/lib/mind/` |
| Upsert/merge logic, embeddings, memory context for the prompt | `src/lib/mind/service.ts` |
| Bot tools: `recall`, `explore`, `remember`, `updateMemory`, `forget`, `unlink`, `webSearch` | `src/lib/ai/tools.ts` |
| Agent (AI SDK `ToolLoopAgent`) and system prompt | `src/lib/ai/agent.ts` |
| Chat endpoint (streams UI messages, persists chats) | `src/app/api/chat/route.ts` |

Each turn: the latest user message is embedded and searched → the top memories and their links go into the system prompt → the agent answers, calling `remember` (batched nodes + links) when it learns something durable → the UI sees the tool result, refetches the graph and highlights what changed.

Node labels are unique (case-insensitive), so "remembering" an existing thing merges into it (tags unioned, importance maxed, summary replaced when a new one is given) instead of creating duplicates.

## Scripts

```bash
pnpm dev         # dev server
pnpm test        # unit + integration tests (vitest, uses the demo model)
pnpm lint
pnpm typecheck
pnpm build
```

## Deploying

Vercel is the natural home (AI Gateway auth is automatic there). Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and **`APP_PASSWORD`** before exposing it: the chat endpoint spends AI credits. The local JSON store is for development only; serverless file systems don't persist.

## Stack

Next.js 16 (App Router, Cache Components) · React 19 · AI SDK 7 · Vercel AI Gateway · Supabase Postgres + pgvector · react-force-graph-2d · Tailwind CSS 4 · Vitest
