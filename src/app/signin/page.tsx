import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · Mindmahp" };

export default function SignInPage() {
  return (
    <main className="app-backdrop grid min-h-dvh place-items-center px-5 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <div className="size-14 rounded-full orb" aria-hidden />
          <div>
            <h1 className="skin-display text-2xl font-semibold tracking-tight text-white">Mindmahp</h1>
            <p className="mt-1 text-sm text-ink-300">Enter your password to talk to Maverick.</p>
          </div>
        </div>
        <Suspense>
          <SignInForm />
        </Suspense>
      </div>
    </main>
  );
}
