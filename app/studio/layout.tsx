import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Studio" };

const nav = [
  { href: "/studio/library", label: "Library" },
  { href: "/studio/timeline", label: "Timeline" },
];

export default function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-8 px-6">
          <Link href="/studio" className="font-display text-lg font-bold tracking-tight">
            WAVE<span className="text-amber">.</span>
            <span className="ml-2 align-middle font-sans text-xs font-medium uppercase tracking-widest text-muted-foreground">
              Studio
            </span>
          </Link>
          <nav aria-label="Studio" className="flex gap-1">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link href="/" className="ml-auto text-sm text-muted-foreground hover:text-foreground">
            Listen
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12">{children}</main>
    </div>
  );
}
