import Link from "next/link";

export function StorageSetupCard() {
  return (
    <section className="panel cut w-full max-w-[520px] p-8">
      <p className="label text-hot text-xs">Storage</p>
      <h1 className="heading mt-3 text-3xl">Use a bucket for paid work</h1>
      <p className="mt-3 text-muted">Models load files from a link. Local disk cannot make one.</p>
      <Link href="/settings/storage" className="btn-primary cut label mt-8 inline-flex min-h-11 items-center px-6 text-sm">
        Open Settings
      </Link>
    </section>
  );
}
