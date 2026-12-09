export default function Loading() {
  return (
    <div role="status" className="flex min-h-svh items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
      <span aria-hidden="true" className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
      Loading your workspace…
    </div>
  );
}
