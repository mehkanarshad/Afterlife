// Placeholder line for the loading skeleton (pale gray gradient sweep).
export function ShimmerLine({ width }: { width: string }) {
  return (
    <div
      className={`h-4 animate-shimmer rounded bg-[linear-gradient(90deg,rgba(200,200,210,0.05)_0%,rgba(200,200,210,0.18)_50%,rgba(200,200,210,0.05)_100%)] bg-[length:200%_100%] motion-reduce:animate-none ${width}`}
    />
  );
}
