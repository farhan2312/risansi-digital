// Client price reference links (SharePoint "Client Pump Price Ref" / "Client Spare Price
// Ref" files) added by hand on Client Quoted Prices (user, 2026-12-23). The portal only
// keeps the link, the file name and its date - the files are never read or changed.
// Client-safe.

/** Risansi's SharePoint (and OneDrive) only. */
const HOSTS = /^risansi(-my)?\.sharepoint\.com$/i;

/** What's wrong with a link, or null. */
export function priceRefUrlProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "Paste the file's SharePoint link.";
  }
  if (u.protocol !== "https:" || !HOSTS.test(u.hostname)) return "Only a Risansi SharePoint link (https://risansi.sharepoint.com/...).";
  return null;
}

/** The file name in a link's path (a direct file link), or "" (a sharing link has none). */
export function fileNameFromUrl(url: string): string {
  try {
    const last = new URL(url.trim()).pathname.split("/").filter(Boolean).pop() ?? "";
    const name = decodeURIComponent(last);
    return /\.\w{2,5}$/.test(name) ? name : "";
  } catch {
    return "";
  }
}

/** The file's date from its name's ddmmyyyy (A001_SPARE_CLIENT_20112023.xlsx), as
 *  yyyy-mm-dd, or "". */
export function fileDateFromName(name: string): string {
  const m = /(\d{2})[-.]?(\d{2})[-.]?(\d{4})(?=\D*$)/.exec(name.replace(/\.\w{2,5}$/, ""));
  if (!m) return "";
  const [, d, mo, y] = m;
  const iso = `${y}-${mo}-${d}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : "";
}
