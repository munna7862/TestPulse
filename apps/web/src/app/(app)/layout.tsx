"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppSidebar } from "../../components/AppSidebar";
import { AppHeader } from "../../components/AppHeader";
import { QuotaBanner } from "../../components/QuotaBanner";
import { ServerWakingBanner } from "../../components/ServerWakingBanner";
import { CreateOrgDialog, CreateProjectDialog } from "../../components/WorkspaceDialogs";
import { WorkspaceProvider } from "../../providers/WorkspaceProvider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [queryClient] = React.useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider>
        <div className="flex min-h-screen bg-background text-foreground">
          {/* App Sidebar */}
          <AppSidebar mobileOpen={mobileMenuOpen} onMobileClose={() => setMobileMenuOpen(false)} />

          {/* Main View Area */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <AppHeader onMobileMenuToggle={() => setMobileMenuOpen(true)} />
            <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
              <div className="mx-auto max-w-7xl">
                <ServerWakingBanner className="mb-6" />
                <QuotaBanner />
                {children}
              </div>
            </main>
          </div>
        </div>
        <CreateOrgDialog />
        <CreateProjectDialog />
      </WorkspaceProvider>
    </QueryClientProvider>
  );
}
