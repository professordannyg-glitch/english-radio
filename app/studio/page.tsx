import Link from "next/link";
import { CalendarClock, CalendarRange, Library } from "lucide-react";

const sections = [
  {
    href: "/studio/library",
    icon: Library,
    title: "Library",
    description: "Upload lessons by level, station IDs, phrases and music beds, by week and day.",
  },
  {
    href: "/studio/weeks",
    icon: CalendarRange,
    title: "Weeks",
    description: "See which week is on air, what the next one still needs, day by day and level by level.",
  },
  {
    href: "/studio/timeline",
    icon: CalendarClock,
    title: "Timeline",
    description: "Programme the 24-hour day and save it as a template.",
  },
];

export default function StudioHome() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Studio</h1>
      <p className="mt-2 text-sm text-muted-foreground">Build the station day, then let it run.</p>
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {sections.map(({ href, icon: Icon, title, description }) => (
          <Link
            key={href}
            href={href}
            className="group rounded-xl border border-border bg-surface p-6 transition-colors duration-200 hover:border-amber/50"
          >
            <Icon aria-hidden className="size-5 text-amber" />
            <h2 className="mt-4 font-medium">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
