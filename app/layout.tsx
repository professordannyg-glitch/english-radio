import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Unbounded } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Expressive display face, used for the station name only.
const display = Unbounded({
  variable: "--font-display-face",
  subsets: ["latin"],
  weight: ["500", "700"],
});

export const metadata: Metadata = {
  title: { default: "Professor Denny English Radio", template: "%s · Professor Denny English Radio" },
  description: "Free 24-hour English radio for learners everywhere, from beginner to advanced.",
  applicationName: "Professor Denny English Radio",
  appleWebApp: { capable: true, title: "Prof. Denny Radio", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#050B1A",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className={`${geistSans.variable} ${geistMono.variable} ${display.variable}`}>
        {children}
      </body>
    </html>
  );
}
