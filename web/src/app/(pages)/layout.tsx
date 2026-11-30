import { Nav } from "@/components/Nav";

/** Subpages opened directly by URL. From the chart they open as modals instead (see app/@modal). */
export default function PagesLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Nav />
      <main className="flex-1">{children}</main>
      <footer className="border-t border-[var(--border)] py-6 px-6 text-xs text-[var(--muted)]">
        <div className="mx-auto max-w-7xl">free data · not investment advice · ideas not trades</div>
      </footer>
    </>
  );
}
