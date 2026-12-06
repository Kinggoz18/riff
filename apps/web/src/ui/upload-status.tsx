import { LOADING } from "./loading";

/** An indeterminate indicator while bytes are being sent or checked. */
export function UploadStatus({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role="status" className="my-3 min-w-0 text-sm text-muted">
    <p className="break-words">{message}</p>
    <div className="mt-2 h-0.5 overflow-hidden bg-line" aria-hidden="true"><div className={LOADING.animated ? "loading-bar-fill" : "h-full w-full bg-hot"} /></div>
  </div>;
}
