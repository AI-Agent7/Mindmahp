"use client";

import { Eye, EyeOff, LogIn } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

export function SignInForm() {
  const params = useSearchParams();
  const wrong = params.get("error") === "1";
  const [show, setShow] = useState(false);
  const [sending, setSending] = useState(false);

  return (
    <form method="post" action="/api/signin" onSubmit={() => setSending(true)} className="space-y-3">
      <input type="hidden" name="next" value={params.get("next") ?? "/"} />
      {/* Lets iPhone Passwords save and fill it under one name. */}
      <input type="text" name="username" autoComplete="username" value="Mindmahp" readOnly hidden />
      <label htmlFor="password" className="block text-sm font-medium text-ink-200">
        Password
      </label>
      <div className="relative">
        <input
          id="password"
          name="password"
          type={show ? "text" : "password"}
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          autoFocus
          aria-invalid={wrong}
          aria-describedby={wrong ? "password-error" : undefined}
          className={`h-12 w-full rounded-xl border bg-ink-900/80 pl-4 pr-12 text-base text-white outline-none transition placeholder:text-ink-500 focus:border-glow-violet/70 focus:ring-2 focus:ring-glow-violet/30 ${
            wrong ? "border-rose-500/60" : "border-white/10"
          }`}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-pressed={show}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center text-ink-400 hover:text-white"
        >
          {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
      {wrong && (
        <p id="password-error" role="alert" className="text-sm text-rose-300">
          That password isn&apos;t right. Check it and try again.
        </p>
      )}
      <button
        type="submit"
        disabled={sending}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-base font-semibold text-ink-950 transition hover:bg-ink-100 disabled:opacity-60"
      >
        <LogIn className="size-4" />
        {sending ? "Signing in…" : "Sign in"}
      </button>
      <p className="pt-2 text-center text-xs text-ink-500">You&apos;ll stay signed in on this device.</p>
    </form>
  );
}
