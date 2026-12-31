import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { getCurrentUser } from "@/lib/session";
import { canSeeShortage } from "@/lib/shortage/access";
import "./shortage.css";

// Shortage planning: a temporary module inside SO2Dispatch with its own look.
// Taking it out: delete app/shortage, lib/shortage and components/shortage,
// the marked lines in proxy.ts, components/risansi/sidebar.tsx and
// bottom-nav.tsx, then run migrations/so2dispatch/0077_shortage_module.down.sql.
// data-plain-head: its tables keep their own headings, not the portal's navy (globals.css).

const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-sans" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-plex-mono" });

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shortage list · Risansi" };

export default async function ShortageLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.must_change_password) redirect("/set-password");
  if (!canSeeShortage(user.role)) {
    return (
      <div className={`sh ${sans.variable} ${mono.variable}`} data-plain-head>
        <div className="denied">
          <p className="lead">Shortage planning is for Admin, Planning, Central Visibility, 360° View, Purchase and Assembly.</p>
          <p className="sub">Your role does not open it.</p>
          <Link className="btn" href="/risansi/dashboard">Back to SO2Dispatch</Link>
        </div>
      </div>
    );
  }
  return <div className={`sh ${sans.variable} ${mono.variable}`} data-plain-head>{children}</div>;
}
