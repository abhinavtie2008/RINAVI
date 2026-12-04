import Link from "next/link";

export function SiteNav() {
  // `py-1` keeps each link a 24px-tall tap target at mobile widths, which the
  // Q3 mobile journey checks (WCAG 2.2 SC 2.5.8).
  return (
    <>
      {/* Keyboard users can jump past this nav on every page that renders it;
          each such page's h1 is #main-content and is programmatically
          focusable, so the skip lands after the nav rather than on the
          wrapper that contains it (WCAG 2.4.1). */}
      {/* Off-screen rather than clipped (sr-only): a clipped link is a 1x1
          target, and the Q3 mobile journey enforces the 24x24 floor (SC 2.5.8).
          Off-screen to the left adds no horizontal scroll, and the link slides
          into view on focus. */}
      <a
        href="#main-content"
        className="absolute -left-[9999px] top-2 z-50 rounded bg-white px-3 py-2 text-black focus:left-2"
      >
        Skip to main content
      </a>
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
    </>
  );
}
