"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  ["/", "Chart"],
  ["/options", "Options"],
  ["/0dte", "0DTE"],
  ["/swings", "Swings"],
  ["/squeeze", "Squeeze"],
  ["/big-fish", "Big fish"],
  ["/crypto", "Crypto"],
  ["/ideas", "Ideas"],
  ["/brain", "Bot brain"],
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <header className="shell-header px-2">
      <nav className="mx-auto max-w-7xl" aria-label="Primary">
        {NAV.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={(href === "/" ? path === "/" : path.startsWith(href)) ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
