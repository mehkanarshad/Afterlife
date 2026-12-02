import { WarningIcon } from "./icons";

/** An orange-bordered alert with a white headline and a muted hint. */
export function AlertCard({ message, hint }: { message: string; hint?: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-md border border-pumpkin/40 border-l-4 border-l-pumpkin bg-crypt px-4 py-3 text-left"
    >
      <WarningIcon className="mt-0.5 h-5 w-5 shrink-0 text-pumpkin" />
      <div>
        <p className="text-sm text-white">{message}</p>
        {hint ? <p className="mt-1 text-xs text-neutral-400">{hint}</p> : null}
      </div>
    </div>
  );
}
