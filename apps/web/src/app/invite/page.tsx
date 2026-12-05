import type { Metadata } from "next";

import { PilotInvite } from "@/features/auth/PilotInvite";

export const metadata: Metadata = {
  title: "Pilot sign-in",
  robots: { index: false, follow: false },
};

export default function InviteRoute() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center justify-center gap-6 px-4"
    >
      <h1 id="main-content" tabIndex={-1} className="text-2xl font-semibold">
        Pilot sign-in
      </h1>
      <PilotInvite />
    </main>
  );
}
