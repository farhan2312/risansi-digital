"use client";

import AuthGuard from "@/components/auth/AuthGuard";
import SettingsPage from "@/screens/admin/SettingsPage";

export default function Page() {
  return (
    <AuthGuard systemAdminOnly>
      <SettingsPage />
    </AuthGuard>
  );
}
