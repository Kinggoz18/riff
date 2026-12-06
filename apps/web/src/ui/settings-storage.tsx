"use client";

import { formatBytes } from "@riff/core";
import { useCallback, useEffect, useState } from "react";
import { getJson, sendJson } from "@/settings/api";
import { defaultPathStyle, maskKey, type SettingsSnapshot } from "@/settings/types";
import { ErrorLine, FieldLabel } from "./fields";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";

export function SettingsStorage() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [kind, setKind] = useState<"local" | "s3">("local");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("");
  const [bucket, setBucket] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [pathStyle, setPathStyle] = useState(true);
  const [pathTouched, setPathTouched] = useState(false);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageMsg, setStorageMsg] = useState<string | null>(null);
  const [storageErr, setStorageErr] = useState<{ message: string; hint: string } | null>(null);
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [migrateLabel, setMigrateLabel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [diskSnap, setDiskSnap] = useState<SettingsSnapshot["disk"] | null>(null);

  useEffect(() => {
    void getJson<SettingsSnapshot>("/api/settings?disk=1").then((got) => {
      if (got.ok) setDiskSnap(got.data.disk);
    });
  }, []);

  useEffect(() => {
    if (!snap) return;
    setKind(snap.storage.kind);
    if (snap.storage.kind === "s3") {
      setEndpoint(snap.storage.endpoint);
      setRegion(snap.storage.region);
      setBucket(snap.storage.bucket);
      setPathStyle(snap.storage.pathStyle);
    }
    setMigrateLabel(
      snap.migrate?.status === "running" || snap.migrate?.status === "queued"
        ? snap.migrate.label
        : snap.migrate?.status === "succeeded"
          ? "Files are in the bucket. Local copies are still on disk."
          : null,
    );
  }, [snap]);

  useEffect(() => {
    if (!pathTouched) setPathStyle(defaultPathStyle(endpoint));
  }, [endpoint, pathTouched]);

  const save = useCallback(() => {
    void savePatch(
      {
        storage: kind === "local" ? { kind: "local", localDir: "files" } : { kind: "s3", bucket, region, endpoint, pathStyle },
        ...(kind === "s3" && accessKeyId && secretAccessKey ? { s3: { accessKeyId, secretAccessKey } } : {}),
      },
      setBusy,
      setSaved,
      setLoadErr,
      setSnap,
    );
  }, [kind, bucket, region, endpoint, pathStyle, accessKeyId, secretAccessKey, setLoadErr, setSnap]);

  async function onTestStorage() {
    setStorageBusy(true);
    setStorageErr(null);
    setStorageMsg(null);
    const res = await sendJson<{ latencyMs: number }>("/api/settings/test-storage", "POST", {
      kind,
      endpoint,
      region,
      bucket,
      pathStyle,
      accessKeyId,
      secretAccessKey,
    });
    setStorageBusy(false);
    if (!res.ok) {
      setStorageErr({ message: res.message, hint: res.hint });
      return;
    }
    setStorageMsg(`Connected. ${Math.round(res.data.latencyMs)} ms.`);
  }

  async function onCopy() {
    setConfirmCopy(false);
    const res = await sendJson<{ id: string }>("/api/settings/migrate", "POST", {});
    if (!res.ok) {
      setStorageErr({ message: res.message, hint: res.hint });
      return;
    }
    setMigrateLabel("Copying files");
  }

  const diskBytes = diskSnap ?? snap?.disk;
  const disk = diskBytes
    ? diskBytes.bytesFree === null
      ? `Used ${formatBytes(diskBytes.bytesUsed)} · Free space unknown`
      : `Used ${formatBytes(diskBytes.bytesUsed)} · Free ${formatBytes(diskBytes.bytesFree)}`
    : "";

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? (
        <>
          <div className="flex gap-2">
            <button type="button" className={`chip cut-sm label text-xs ${kind === "local" ? "chip-on" : ""}`} onClick={() => setKind("local")}>
              Local
            </button>
            <button type="button" className={`chip cut-sm label text-xs ${kind === "s3" ? "chip-on" : ""}`} onClick={() => setKind("s3")}>
              S3
            </button>
          </div>
          {kind === "local" ? (
            <p className="text-sm text-muted">Files stay in the data folder on this computer.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted">Access key and secret come from Manage R2 API Tokens. Endpoint is the host only; bucket name goes in Bucket.</p>
              <div>
                <FieldLabel htmlFor="settings-endpoint" mark="required">Endpoint</FieldLabel>
                <input id="settings-endpoint" className="field cut-sm w-full font-mono" value={endpoint} disabled={storageBusy} required autoComplete="off" onChange={(e) => setEndpoint(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="settings-region" mark="required">Region</FieldLabel>
                <input id="settings-region" className="field cut-sm w-full font-mono" value={region} disabled={storageBusy} required placeholder="auto" autoComplete="off" onChange={(e) => setRegion(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="settings-bucket" mark="required">Bucket</FieldLabel>
                <input id="settings-bucket" className="field cut-sm w-full font-mono" value={bucket} disabled={storageBusy} required autoComplete="off" onChange={(e) => setBucket(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="settings-access" mark={snap.secrets.s3.last4 ? "optional" : "required"}>Access key</FieldLabel>
                <input
                  id="settings-access"
                  className="field cut-sm w-full font-mono"
                  value={accessKeyId}
                  disabled={storageBusy}
                  required={!snap.secrets.s3.last4}
                  autoComplete="off"
                  placeholder={snap.secrets.s3.last4 ? maskKey(snap.secrets.s3.last4) : undefined}
                  onChange={(e) => setAccessKeyId(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="settings-secret" mark={snap.secrets.s3.last4 ? "optional" : "required"}>Secret</FieldLabel>
                <input
                  id="settings-secret"
                  type="password"
                  className="field cut-sm w-full font-mono"
                  value={secretAccessKey}
                  disabled={storageBusy}
                  required={!snap.secrets.s3.last4}
                  autoComplete="off"
                  onChange={(e) => setSecretAccessKey(e.target.value)}
                />
              </div>
              <details className="disclosure">
                <summary className="label text-xs text-muted">Path-style · optional</summary>
                <div className="disclosure-body">
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="check"
                      checked={pathStyle}
                      disabled={storageBusy}
                      onChange={(e) => {
                        setPathTouched(true);
                        setPathStyle(e.target.checked);
                      }}
                    />
                    Path-style
                  </label>
                </div>
              </details>
            </div>
          )}
          {storageMsg ? <p className="text-sm">{storageMsg}</p> : null}
          {storageErr ? <ErrorLine message={storageErr.message} hint={storageErr.hint} /> : null}
          {migrateLabel ? <p className="font-mono text-sm">{migrateLabel}</p> : null}
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" onClick={() => void onTestStorage()} disabled={storageBusy}>
              {storageBusy ? "Testing…" : "Test connection"}
            </button>
            {kind === "s3" ? (
              <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" onClick={() => setConfirmCopy(true)}>
                Copy files
              </button>
            ) : null}
          </div>
          {confirmCopy ? (
            <div className="panel cut-sm p-4">
              <p className="text-sm">Copy every file to the bucket? Local files stay until the copy finishes.</p>
              <div className="mt-3 flex gap-3">
                <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" onClick={() => setConfirmCopy(false)}>
                  Cancel
                </button>
                <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" onClick={() => void onCopy()}>
                  Copy files
                </button>
              </div>
            </div>
          ) : null}
          <p className="font-mono text-sm text-muted">{disk}</p>
          <SaveBar busy={busy} saved={saved} onSave={save} />
        </>
      ) : null}
    </SettingsBody>
  );
}
