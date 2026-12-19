import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand-icon";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Professor Denny English Radio",
    short_name: "Prof. Denny Radio",
    description: "Free English radio for learners everywhere: beginner to advanced, 24 hours a day.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: BRAND.charcoal,
    theme_color: BRAND.charcoal,
    lang: "en",
    categories: ["education", "music"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
