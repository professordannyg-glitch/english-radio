import { ImageResponse } from "next/og";
import { BrandIcon } from "@/lib/brand-icon";

// Manifest icons, rendered once at build time (static files, no function call per request).
const ICONS = {
  "icon-192.png": { size: 192, maskable: false },
  "icon-512.png": { size: 512, maskable: false },
  "maskable-512.png": { size: 512, maskable: true },
} as const;
type IconName = keyof typeof ICONS;

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(ICONS).map((name) => ({ name }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const icon = ICONS[(await params).name as IconName];
  return new ImageResponse(<BrandIcon size={icon.size} maskable={icon.maskable} />, { width: icon.size, height: icon.size });
}
