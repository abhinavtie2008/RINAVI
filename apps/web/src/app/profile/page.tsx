import type { Metadata } from "next";

import { SiteNav } from "@/components/SiteNav";
import { ProfilePage } from "@/features/profile/ProfilePage";

export const metadata: Metadata = { title: "Your profile" };

export default function ProfileRoute() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center gap-6 py-12">
      <SiteNav />
      <h1 id="main-content" tabIndex={-1} className="text-2xl font-semibold">Your profile</h1>
      <ProfilePage />
    </main>
  );
}
