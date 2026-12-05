import type { Metadata } from "next";

import { SiteNav } from "@/components/SiteNav";
import { AccountPage } from "@/features/account/AccountPage";

export const metadata: Metadata = { title: "Your data" };

export default function AccountRoute() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center gap-6 py-12">
      <SiteNav />
      <h1 id="main-content" tabIndex={-1} className="text-2xl font-semibold">Your data</h1>
      <AccountPage />
    </main>
  );
}
