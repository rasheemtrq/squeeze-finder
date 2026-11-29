import clsx from "clsx";

const TONE: Record<string, string> = {
  "options:gamma_setup": "tag-green",
  "options:call_heavy": "tag-yellow",
  "si:squeeze_setup": "tag-green",
  "si:extreme_si": "tag-green",
  "sentiment:hot": "tag-yellow",
  "sentiment:bearish_crowd": "tag-red",
  "ta:breakout_highvol": "tag-green",
  "ta:breakout_lowvol": "tag-yellow",
  "ta:overextended": "tag-red",
  "ta:volume_spike": "tag-yellow",
  "catalyst:imminent": "tag-green",
  "catalyst:near": "tag-yellow",
  "risk:illiquid": "tag-red",
  "risk:late_party": "tag-red",
  "iv:cheap": "tag-green",
  "iv:rich": "tag-red",
  "earnings:this_week": "tag-red",
  "earnings:before_expiry": "tag-yellow",
  "bearish:unproven": "tag-yellow",
};

export function Flag({ flag }: { flag: string }) {
  return (
    <span className={clsx("tag", TONE[flag] ?? "tag-outline", flag.includes("STALE") && "italic")}>
      {flag}
    </span>
  );
}
