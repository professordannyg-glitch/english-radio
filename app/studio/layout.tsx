import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { auth, signOut } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { StationName } from "@/components/station-name";
import { WeekBanner } from "@/components/studio/week-banner";

export const runtime = "nodejs";
export const metadata: Metadata = { title: "Studio" };

async function logout() {
  "use server";
  await signOut({ redirectTo: "/" });
}

const nav = [
  { href: "/studio/library", label: "Library" },
  { href: "/studio/weeks", label: "Weeks" },
  { href: "/studio/timeline", label: "Timeline" },
  { href: "/studio/transcripts", label: "Transcripts" },
  { href: "/studio/requests", label: "Script Requests" },
];

// Auth gate lives here (Node runtime), not in middleware. Server actions still call requireAdmin().
export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!(await auth())?.user) redirect("/login");
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-8 px-6">
          <Link href="/studio" className="shrink-0 text-lg">
            <StationName compact />
            <span className="ml-2 align-middle font-sans text-xs font-medium uppercase tracking-widest text-muted-foreground">
              Studio
            </span>
          </Link>
          <nav aria-label="Studio" className="flex min-w-0 gap-1 overflow-x-auto">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link href="/" className="ml-auto text-sm text-muted-foreground hover:text-foreground">
            Listen
          </Link>
          <form action={logout}>
            <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
              <LogOut />
            </Button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12">
        <Suspense fallback={null}>
          <WeekBanner />
        </Suspense>
        {children}
      </main>
    </div>
  );
}
