"use client";

import { useState } from "react";
import type { OptionsScan } from "@/lib/api";
import { OptionsPlaysTable } from "./OptionsPlaysTable";
import { PremiumTable } from "./PremiumTable";

export function OptionsTabs({ data }: { data: OptionsScan }) {
  const [tab, setTab] = useState<"buy" | "sell">("buy");
  return (
    <>
      <div className="switcher mb-4" role="tablist" aria-label="Strategy">
        <button role="tab" aria-selected={tab === "buy"} onClick={() => setTab("buy")}>
          Directional buys ({data.results.length})
        </button>
        <button role="tab" aria-selected={tab === "sell"} onClick={() => setTab("sell")}>
          Premium selling ({data.premium.length})
        </button>
      </div>
      {tab === "buy" ? <OptionsPlaysTable plays={data.results} /> : <PremiumTable plays={data.premium} />}
    </>
  );
}
