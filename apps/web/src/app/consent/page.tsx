import type { Metadata } from "next";

import { SiteNav } from "@/components/SiteNav";
import { ConsentPage } from "@/features/consent/ConsentPage";

export const metadata: Metadata = { title: "Consent" };

export default function ConsentRoute() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center gap-6 py-12">
      <SiteNav />
      <h1 id="main-content" tabIndex={-1} className="text-2xl font-semibold">Consent</h1>
      <ConsentPage />
    </main>
  );
}
