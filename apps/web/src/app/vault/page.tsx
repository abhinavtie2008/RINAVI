import type { Metadata } from "next";

import { SiteNav } from "@/components/SiteNav";
import { VaultPage } from "@/features/vault/VaultPage";

export const metadata: Metadata = { title: "Document vault" };

export default function VaultRoute() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center gap-6 py-12">
      <SiteNav />
      <h1 id="main-content" tabIndex={-1} className="text-2xl font-semibold">Document vault</h1>
      <VaultPage />
    </main>
  );
}
