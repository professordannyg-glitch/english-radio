import type { Metadata } from "next";
import { Music } from "lucide-react";
import { EmptyState } from "@/components/empty-state";

export const metadata: Metadata = { title: "Library" };

export default function LibraryPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
      <EmptyState
        className="mt-10"
        icon={Music}
        title="Your library is empty"
        description="Uploads arrive here with their duration and tags read automatically."
      />
    </>
  );
}
