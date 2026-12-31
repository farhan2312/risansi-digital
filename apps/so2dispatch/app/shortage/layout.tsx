import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import "./shortage.css";

// Shortage planning: a temporary module inside SO2Dispatch with its own look.
// Taking it out: delete app/shortage, lib/shortage and components/shortage,
// the marked lines in proxy.ts, components/risansi/sidebar.tsx and
// bottom-nav.tsx, then run migrations/so2dispatch/0077_shortage_module.down.sql
// (and 0078's down).
// data-plain-head: its tables keep their own headings, not the portal's navy (globals.css).
// Sign-in and role are checked in page.tsx (and in every action), not here:
// a layout that waits on the session would hold back loading.tsx.

const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-sans" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-plex-mono" });

export const metadata: Metadata = { title: "Shortage list · Risansi" };

export default function ShortageLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`sh ${sans.variable} ${mono.variable}`} data-plain-head>
      {children}
    </div>
  );
}
