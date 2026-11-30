"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

/**
 * A subpage shown over the chart (see app/@modal). The chart underneath stays
 * mounted; closing with the button, Escape or a backdrop click returns to it.
 * `wide` is for the scan tables, which need the room to avoid sideways scrolling.
 */
export function RouteModal({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onClose={() => router.push("/")}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()} // the backdrop
      className={`${wide ? "md:w-[min(76rem,calc(100vw-4rem))]" : "md:w-[min(60rem,calc(100vw-8rem))]"} m-auto w-[calc(100vw-1rem)] max-w-none max-h-[calc(100dvh-1rem)] md:max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-3xl bg-[var(--background)] text-[var(--foreground)] ring-1 ring-[var(--border-strong)] backdrop:bg-black/70 backdrop:backdrop-blur-sm`}
    >
      {/* its own row, so it never sits on top of the page's header buttons */}
      <div className="sticky top-0 z-10 flex justify-end px-3 pt-3 -mb-3">
        <button
          aria-label="Close"
          onClick={() => ref.current?.close()}
          className="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--muted)] hover:text-white hover:bg-[var(--border-strong)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
