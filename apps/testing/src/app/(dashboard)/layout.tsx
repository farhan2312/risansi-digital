"use client";

import type { ReactNode } from "react";

import AuthGuard from "@/components/auth/AuthGuard";
import DashboardLayout from "@/layouts/DashboardLayout";
import { NewRequisitionProvider } from "@/components/requisition/NewRequisitionDialog";
import { AuthProvider } from "@/contexts/AuthContext";

export default function DashboardGroupLayout({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <AuthGuard>
        <NewRequisitionProvider>
          <DashboardLayout>{children}</DashboardLayout>
        </NewRequisitionProvider>
      </AuthGuard>
    </AuthProvider>
  );
}
