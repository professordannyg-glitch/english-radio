import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { auth, signIn } from "@/lib/auth";
import { Button } from "@/components/ui/button";

export const runtime = "nodejs";
export const metadata: Metadata = { title: "Sign in" };

async function login(formData: FormData) {
  "use server";
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      redirectTo: "/studio",
    });
  } catch (error) {
    if (error instanceof AuthError) redirect("/login?error=1");
    throw error; // signIn's own redirect on success
  }
}

const inputClass =
  "h-12 w-full rounded-lg border border-border bg-surface px-4 text-base text-foreground placeholder:text-muted-foreground/70 transition-colors duration-200 focus:border-amber/60 focus:outline-none";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await auth())?.user) redirect("/studio");
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        WAVE<span className="text-amber">.</span>
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">Sign in to the studio.</p>
      <form action={login} className="mt-10 flex flex-col gap-4">
        <label className="flex flex-col gap-2 text-sm">
          Email
          <input name="email" type="email" autoComplete="username" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-2 text-sm">
          Password
          <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
        </label>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            That email and password don&apos;t match.
          </p>
        ) : null}
        <Button type="submit" size="lg" className="mt-2">
          Sign in
        </Button>
      </form>
    </main>
  );
}
