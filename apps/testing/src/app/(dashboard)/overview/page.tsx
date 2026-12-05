import { redirect } from "next/navigation";

/** The Dashboard's old address. Kept so bookmarks and open tabs still land on it. */
export default function OldOverviewRoute() {
  redirect("/dashboard");
}
