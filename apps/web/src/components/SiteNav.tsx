import Link from "next/link";

export function SiteNav() {
  // `py-1` keeps each link a 24px-tall tap target at mobile widths, which the
  // Q3 mobile journey checks (WCAG 2.2 SC 2.5.8).
  return (
    <nav aria-label="Main" className="flex items-center gap-4 text-sm">
      <Link href="/applications" className="py-1 underline">
        Applications
      </Link>
      <Link href="/locker" className="py-1 underline">
        Locker
      </Link>
      <Link href="/consent" className="py-1 underline">
        Consent
      </Link>
      <Link href="/account" className="py-1 underline">
        Your data
      </Link>
    </nav>
  );
}
