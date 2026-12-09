import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";
import { isAppPasswordConfigured, sanitizeNextPath } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in — Reelkit",
  description: "Enter the global password to access Reelkit.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params?.next);
  const configured = isAppPasswordConfigured();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl items-center justify-center px-4 py-12 sm:px-6">
      <LoginForm configured={configured} nextPath={nextPath} />
    </main>
  );
}
