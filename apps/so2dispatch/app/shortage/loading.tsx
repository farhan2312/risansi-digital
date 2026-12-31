import Image from "next/image";
import { PackageSearch } from "lucide-react";
import logo from "@/assets/logo.png";

// Shortage planning (temporary module): shown at once when the page is opened,
// while the open SOs, BOMs and stock are read. CSS only, no script.

const STEPS = ["Checking your access", "Reading open SOs and ECs", "Matching BOMs and store stock", "Working out the shortage"];

export default function ShortageLoading() {
  return (
    <div className="app boot" role="status" aria-live="polite" aria-label="Opening shortage planning">
      <aside className="side">
        <div className="brand">
          <div className="logo">
            <Image src={logo} alt="Risansi" width={132} height={94} style={{ width: 132, height: "auto" }} priority />
          </div>
          <div className="mod">Shortage planning</div>
        </div>
        <nav aria-hidden>
          {[96, 124, 88, 132].map((w, i) => (
            <span key={i} className="sk-nav">
              <i className="sk dark" />
              <b className="sk dark" style={{ width: w }} />
            </span>
          ))}
        </nav>
      </aside>
      <div className="col">
        <div className="topbar" aria-hidden />
        <header className="top" aria-hidden>
          <div className="ttl">
            <span className="sk" style={{ width: 150, height: 18, marginBottom: 6 }} />
            <span className="sk" style={{ width: 340, height: 11 }} />
          </div>
          <div className="fresh">
            {[92, 120, 120].map((w, i) => (
              <span key={i} className="sk pill" style={{ width: w }} />
            ))}
          </div>
        </header>
        <main className="shortage">
          <div className="ghost" aria-hidden>
            <div className="kpis">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="kpi">
                  <span className="sk" style={{ width: "55%", height: 12 }} />
                  <span className="sk" style={{ width: "40%", height: 24, margin: "12px 0 8px" }} />
                  <span className="sk" style={{ width: "70%", height: 10 }} />
                </div>
              ))}
            </div>
            <div className="sk-table">
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className="sk-row">
                  {[14, 18, 12, 14, 20, 8, 8].map((w, j) => (
                    <span key={j} className="sk" style={{ width: `${w}%` }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="loader">
            <div className="orb" aria-hidden>
              <span className="halo" />
              <svg viewBox="0 0 120 120">
                <defs>
                  <linearGradient id="sh-ring" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#1d5fd1" />
                    <stop offset="100%" stopColor="#6aa2ff" stopOpacity="0.1" />
                  </linearGradient>
                </defs>
                <circle cx="60" cy="60" r="52" fill="none" stroke="#e6edf8" strokeWidth="6" />
                <circle cx="60" cy="60" r="52" fill="none" stroke="url(#sh-ring)" strokeWidth="6" strokeLinecap="round" strokeDasharray="110 217" />
              </svg>
              <span className="core">
                <PackageSearch className="i" />
              </span>
            </div>
            <h2>Opening shortage planning</h2>
            <p className="muted">Orders are read live from SO2Dispatch</p>
            <ol className="steps">
              {STEPS.map((s, i) => (
                <li key={s} className={i === STEPS.length - 1 ? "last" : undefined} style={{ "--i": i } as React.CSSProperties}>
                  <span className="tick" />
                  {s}
                </li>
              ))}
            </ol>
          </div>
        </main>
      </div>
    </div>
  );
}
