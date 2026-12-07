export type StatusWord = "Queued" | "Working" | "Ready" | "Needs you" | "Failed" | "Cancelled";
export function StatusDot({ status, word = true }: { status: StatusWord; word?: boolean }) {
  return <span className="kit-status" data-status={status} title={status}><i aria-hidden="true" /><span className={word ? undefined : "sr-only"}>{status}</span></span>;
}
