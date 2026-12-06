"use client";

import { picksForTier, qualityFromRoles, type QualityPreset } from "@riff/core";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { modelReadiness } from "@/settings/readiness";
import { brand } from "@/brand";
import { getJson, sendJson } from "@/settings/api";
import {
  defaultPathStyle,
  EMPTY_LISTS,
  EMPTY_ROLES,
  maskKey,
  parseStep,
  type DeadPin,
  type ModelRoles,
  type RoleLists,
  type SettingsSnapshot,
  type Step,
} from "@/settings/types";
import { ErrorLine, FieldLabel, ModelCheckWarnings, QualityPresetBar, RoleSelects } from "./fields";
import { StatusDot } from "./kit";
import { WelcomeFrame } from "./welcome-frame";

const TABS: Array<{ id: Step; label: string }> = [
  { id: "key", label: "Keys" },
  { id: "storage", label: "Storage" },
  { id: "models", label: "Quality" },
];

const questions: Record<Step, string> = {
  key: "Which keys will you use?",
  storage: "Where should Riff keep files?",
  models: "What quality do you want?",
};

export function OnboardingForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const urlStep = parseStep(sp.get("step"));
  const [snap, setSnap] = useState<SettingsSnapshot | null>(null);
  const [loadErr, setLoadErr] = useState<{ message: string; hint: string } | null>(null);
  const [keyValue, setKeyValue] = useState("");
  const [falKeyValue, setFalKeyValue] = useState("");
  const [keyOk, setKeyOk] = useState(false);
  const [falOk, setFalOk] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyErr, setKeyErr] = useState<{ message: string; hint: string } | null>(null);
  const [falErr, setFalErr] = useState<{ message: string; hint: string } | null>(null);
  const [modelCount, setModelCount] = useState<number | null>(null);
  const [falModelCount, setFalModelCount] = useState<number | null>(null);
  const [lists, setLists] = useState<RoleLists>(EMPTY_LISTS);
  const [listsLoading, setListsLoading] = useState(false);
  const [roles, setRoles] = useState<ModelRoles>(EMPTY_ROLES);
  const [deadPins, setDeadPins] = useState<DeadPin[]>([]);
  const [customUi, setCustomUi] = useState(false);
  const [kind, setKind] = useState<"local" | "s3">("local");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("");
  const [bucket, setBucket] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [pathStyle, setPathStyle] = useState(true);
  const [pathTouched, setPathTouched] = useState(false);
  const [storageOk, setStorageOk] = useState(false);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageMsg, setStorageMsg] = useState<string | null>(null);
  const [storageErr, setStorageErr] = useState<{ message: string; hint: string } | null>(null);
  const [doneBusy, setDoneBusy] = useState(false);
  const [doneError, setDoneError] = useState<{ message: string; hint: string } | null>(null);

  const step: Step = urlStep ?? snap?.suggestedStep ?? "key";
  const last4 = snap?.secrets.replicate.last4 ?? null;
  const falLast4 = snap?.secrets.fal?.last4 ?? null;

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const res = await getJson<SettingsSnapshot>("/api/settings");
      if (!res.ok) {
        setLoadErr({ message: res.message, hint: res.hint });
        return;
      }
      setSnap(res.data);
      setRoles(res.data.modelRoles);
      setKind(res.data.storage.kind);
      if (res.data.storage.kind === "s3") {
        setEndpoint(res.data.storage.endpoint);
        setRegion(res.data.storage.region);
        setBucket(res.data.storage.bucket);
        setPathStyle(res.data.storage.pathStyle);
      }
      if (res.data.secrets.replicate.last4) setKeyOk(true);
      if (res.data.secrets.fal?.last4) setFalOk(true);
      if (res.data.storage.kind === "local" || res.data.secrets.s3.last4) setStorageOk(true);
    } catch {
      setLoadErr({ message: "Setup could not be loaded.", hint: "Try again." });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!pathTouched) setPathStyle(defaultPathStyle(endpoint));
  }, [endpoint, pathTouched]);

  useEffect(() => {
    if (step !== "models" || !(keyOk || falOk)) return;
    if (Object.values(lists).some((rows) => rows.length > 0)) return;
    setListsLoading(true);
    void (async () => {
      const res = await getJson<{
        lists: RoleLists;
        roles: ModelRoles;
        deadPins?: DeadPin[];
      }>("/api/settings/models");
      setListsLoading(false);
      if (!res.ok) return;
      setLists(res.data.lists);
      setRoles(res.data.roles);
      setDeadPins(res.data.deadPins ?? []);
    })();
  }, [step, keyOk, falOk, lists]);

  const storageReady = kind === "local" || storageOk;
  const readiness = modelReadiness(roles, lists, { replicate: keyOk, fal: falOk });
  const modelsReady = readiness.every((role) => role.ready);
  const detected = qualityFromRoles(roles);
  const quality: QualityPreset = customUi || detected === "custom" ? "custom" : detected;

  useEffect(() => {
    if (detected === "custom") setCustomUi(true);
  }, [detected]);

  const runPrimary = useCallback(async () => {
    if (step === "key") {
      if (!(keyOk || falOk)) return;
      router.push("/onboarding?step=storage");
      return;
    }
    if (step === "storage") {
      if (!storageReady) return;
      await sendJson("/api/settings", "PUT", {
        storage:
          kind === "local"
            ? { kind: "local", localDir: "files" }
            : { kind: "s3", bucket, region, endpoint, pathStyle },
        ...(kind === "s3" && accessKeyId && secretAccessKey ? { s3: { accessKeyId, secretAccessKey } } : {}),
      });
      router.push("/onboarding?step=models");
      return;
    }
    if (!modelsReady || doneBusy) return;
    setDoneBusy(true);
    setDoneError(null);
    try {
      const res = await sendJson("/api/settings", "PUT", { onboarded: true, modelRoles: roles });
      if (res.ok) router.push("/?welcome=1");
      else setDoneError({ message: res.message, hint: res.hint });
    } catch {
      setDoneError({ message: "Setup could not be saved.", hint: "Try again." });
    } finally {
      setDoneBusy(false);
    }
  }, [step, keyOk, falOk, storageReady, modelsReady, doneBusy, kind, bucket, region, endpoint, pathStyle, accessKeyId, secretAccessKey, roles, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void runPrimary();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runPrimary]);

  const primaryDisabled = useMemo(() => {
    if (step === "key") return !(keyOk || falOk);
    if (step === "storage") return !storageReady;
    return !modelsReady || doneBusy;
  }, [step, keyOk, falOk, storageReady, modelsReady, doneBusy]);

  async function onTestKeys() {
    const typed: Array<"replicate" | "fal"> = [];
    if (keyValue.trim()) typed.push("replicate");
    if (falKeyValue.trim()) typed.push("fal");
    const targets =
      typed.length > 0
        ? typed
        : ([...(last4 ? (["replicate"] as const) : []), ...(falLast4 ? (["fal"] as const) : [])] as Array<
            "replicate" | "fal"
          >);
    if (targets.length === 0) {
      setKeyErr({ message: "Paste a key to continue.", hint: "" });
      setKeyOk(false);
      return;
    }
    setKeyBusy(true);
    setKeyErr(null);
    setFalErr(null);
    let nextLists = lists;
    let nextRoles = roles;
    let nextDead = deadPins;
    for (const provider of targets) {
      const isFal = provider === "fal";
      const value = (isFal ? falKeyValue : keyValue).trim();
      const res = await sendJson<{
        ok: true;
        modelCount: number;
        lists: RoleLists;
        roles: ModelRoles;
        deadPins?: DeadPin[];
      }>("/api/settings/test-key", "POST", { key: value, provider });
      if (!res.ok) {
        if (isFal) {
          setFalOk(false);
          setFalErr({ message: res.message, hint: res.hint });
        } else {
          setKeyOk(false);
          setKeyErr({ message: res.message, hint: res.hint });
        }
        continue;
      }
      nextLists = res.data.lists;
      nextRoles = res.data.roles;
      nextDead = res.data.deadPins ?? [];
      const four = value.length <= 4 ? value : value.slice(-4);
      if (isFal) {
        setFalOk(true);
        setFalModelCount(res.data.modelCount);
        if (value) {
          setFalKeyValue("");
          setSnap((s) => (s ? { ...s, secrets: { ...s.secrets, fal: { last4: four } } } : s));
        }
      } else {
        setKeyOk(true);
        setModelCount(res.data.modelCount);
        if (value) {
          setKeyValue("");
          setSnap((s) => (s ? { ...s, secrets: { ...s.secrets, replicate: { last4: four } } } : s));
        }
      }
    }
    setLists(nextLists);
    setRoles(nextRoles);
    setDeadPins(nextDead);
    setKeyBusy(false);
  }

  async function onTestStorage() {
    setStorageBusy(true);
    setStorageErr(null);
    setStorageMsg(null);
    const res = await sendJson<{ ok: true; latencyMs: number }>(
      "/api/settings/test-storage",
      "POST",
      { kind, endpoint, region, bucket, pathStyle, accessKeyId, secretAccessKey },
    );
    setStorageBusy(false);
    if (!res.ok) {
      setStorageOk(false);
      setStorageErr({ message: res.message, hint: res.hint });
      return;
    }
    setStorageOk(true);
    setStorageMsg(`Connected. ${Math.round(res.data.latencyMs)} ms.`);
  }

  if (loadErr) {
    return (
      <WelcomeFrame label="Setup">
        <SetupLogo />
        <ErrorLine message={loadErr.message} />
        <button type="button" className="btn-outline cut-sm min-h-11 w-fit px-4" onClick={() => void load()}>Try again</button>
      </WelcomeFrame>
    );
  }

  if (!snap) {
    return (
      <WelcomeFrame label="Setup"><SetupLoading /></WelcomeFrame>
    );
  }

  return (
    <WelcomeFrame label="Setup">
      <SetupLogo />
      <nav className="setup-steps" aria-label="Setup steps">
        {TABS.map(tab => <Link key={tab.id} href={`/onboarding?step=${tab.id}`} aria-current={step === tab.id ? "step" : undefined}>{tab.label}</Link>)}
      </nav>
      <h1 className="setup-question">{questions[step]}</h1>

      {step === "key" ? (
        <div className="setup-fields">
          <div>
            <FieldLabel htmlFor="api-key">API key</FieldLabel>
            <input
              id="api-key"
              type="password"
              autoComplete="off"
              className="field cut-sm w-full font-mono"
              value={keyValue}
              placeholder={maskKey(last4)}
              onChange={(e) => {
                setKeyValue(e.target.value);
                setKeyOk(false);
                setKeyErr(null);
              }}
            />
          </div>
          <KeyOutcome saved={Boolean(last4) && !keyValue.trim()} verified={keyOk} count={modelCount} />
          {keyErr ? <ErrorLine message={keyErr.message} hint={keyErr.hint} /> : null}
          <details className="disclosure">
            <summary className="label text-xs text-muted">Optional Fal key</summary>
            <div className="disclosure-body">
              <div>
                <FieldLabel htmlFor="fal-key">Fal key</FieldLabel>
                <input
                  id="fal-key"
                  type="password"
                  autoComplete="off"
                  className="field cut-sm w-full font-mono"
                  value={falKeyValue}
                  placeholder={maskKey(falLast4)}
                  onChange={(e) => {
                    setFalKeyValue(e.target.value);
                    setFalOk(false);
                    setFalErr(null);
                  }}
                />
              </div>
              <KeyOutcome saved={Boolean(falLast4) && !falKeyValue.trim()} verified={falOk} count={falModelCount} />
              {falErr ? <ErrorLine message={falErr.message} hint={falErr.hint} /> : null}
            </div>
          </details>
          <div className="setup-actions">
            <button type="button" className="btn-outline cut label min-h-11 text-sm" onClick={() => void onTestKeys()} disabled={keyBusy}>
              {keyBusy ? "Testing…" : "Test key"}
            </button>
            <button type="button" className="btn-primary cut label min-h-11 text-sm" disabled={primaryDisabled} onClick={() => void runPrimary()}>
              Next: storage
            </button>
          </div>
        </div>
      ) : null}

      {step === "storage" ? (
        <div className="setup-fields">
          <p className="text-sm text-muted">Live generation needs a bucket so models can read your media. We recommend Cloudflare R2; other S3-compatible buckets work. <Link className="underline" href="/guide/r2">Set up R2</Link></p>
          <button type="button" className="btn-quiet min-h-11 w-fit" onClick={() => {
            const local = kind === "s3";
            setKind(local ? "local" : "s3");
            setStorageOk(local);
            setStorageErr(null);
            setStorageMsg(null);
          }}>{kind === "local" ? "Use a bucket" : "Use local files"}</button>
          {kind === "local" ? (
            <p className="text-sm text-muted">Files stay in the data folder on this computer.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted">Access key and secret come from Manage R2 API Tokens. Endpoint is the host only; bucket name goes in Bucket.</p>
              <div>
                <FieldLabel htmlFor="endpoint" mark="required">Endpoint</FieldLabel>
                <input id="endpoint" className="field cut-sm w-full font-mono" value={endpoint} disabled={storageBusy} required autoComplete="off" onChange={(e) => setEndpoint(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="region" mark="required">Region</FieldLabel>
                <input id="region" className="field cut-sm w-full font-mono" value={region} disabled={storageBusy} required placeholder="auto" autoComplete="off" onChange={(e) => setRegion(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="bucket" mark="required">Bucket</FieldLabel>
                <input id="bucket" className="field cut-sm w-full font-mono" value={bucket} disabled={storageBusy} required autoComplete="off" onChange={(e) => setBucket(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="access-key" mark="required">Access key</FieldLabel>
                <input id="access-key" className="field cut-sm w-full font-mono" value={accessKeyId} disabled={storageBusy} required autoComplete="off" onChange={(e) => setAccessKeyId(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="secret" mark="required">Secret</FieldLabel>
                <input id="secret" type="password" className="field cut-sm w-full font-mono" value={secretAccessKey} disabled={storageBusy} required autoComplete="off" onChange={(e) => setSecretAccessKey(e.target.value)} />
              </div>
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
                Path-style · optional
              </label>
            </div>
          )}
          {storageMsg ? <p className="text-sm">{storageMsg}</p> : null}
          {storageErr ? <ErrorLine message={storageErr.message} hint={storageErr.hint} /> : null}
          <div className="setup-actions">
            {kind === "s3" ? (
              <button type="button" className="btn-outline cut label min-h-11 text-sm" onClick={() => void onTestStorage()} disabled={storageBusy}>
                {storageBusy ? "Testing…" : "Test connection"}
              </button>
            ) : (
              <Link href="/onboarding?step=key" className="btn-outline cut label inline-flex min-h-11 items-center justify-center text-sm">
                Back
              </Link>
            )}
            <button type="button" className="btn-primary cut label min-h-11 text-sm" disabled={primaryDisabled} onClick={() => void runPrimary()}>
              Next: quality
            </button>
          </div>
          {kind === "s3" ? (
            <Link href="/onboarding?step=key" className="btn-outline cut label inline-flex min-h-11 items-center justify-center text-sm">
              Back
            </Link>
          ) : null}
        </div>
      ) : null}

      {step === "models" ? (
        <div className="setup-fields">
          <QualityPresetBar value={quality} includeCustom={quality === "custom"} onChange={preset => {
            setCustomUi(preset === "custom");
            if (preset !== "custom") setRoles(picksForTier(preset));
          }} />
          <ModelCheckWarnings roles={roles} pins={deadPins} />
          {!modelsReady && !listsLoading ? (
            <p className="text-sm text-muted">
              Each role needs a connected model. See{" "}
              <Link href="/guide/quality#faces" className="underline decoration-hairline underline-offset-4">
                Quality in the guide
              </Link>{" "}
              for face references.
            </p>
          ) : null}
          <details className="setup-roles">
            <summary className="min-h-11">Model roles</summary>
            <div className="setup-fields">
              {quality !== "custom" ? <button type="button" className="btn-quiet min-h-11 w-fit" onClick={() => setCustomUi(true)}>Customize roles</button> : null}
              <RoleSelects lists={lists} roles={roles} loading={listsLoading} mode={quality === "custom" ? "custom" : "catalog"}
                onChange={(key, id) => setRoles(current => ({ ...current, [key]: id }))} />
            </div>
          </details>
          {doneError ? <ErrorLine message={doneError.message} hint={doneError.hint} /> : null}
          <div className="setup-actions">
            <Link href="/onboarding?step=storage" className="btn-outline cut label inline-flex min-h-11 items-center justify-center text-sm">
              Back
            </Link>
            <button type="button" className="btn-primary cut label min-h-11 text-sm" disabled={primaryDisabled} onClick={() => void runPrimary()}>
              {doneBusy ? "Saving…" : "Done"}
            </button>
          </div>
        </div>
      ) : null}
    </WelcomeFrame>
  );
}

function KeyOutcome({ saved, verified, count }: { saved: boolean; verified: boolean; count: number | null }) {
  const tested = verified && count !== null;
  if (!saved && !tested) return null;
  return <p className="setup-key-outcome" role="status">
    <StatusDot status="Ready" word={false} />
    <span className="label">{tested ? "Key works" : "Saved"}</span>
    {tested ? <span>Connected. {count} models ready.</span> : null}
  </p>;
}

function SetupLogo() {
  const { logo } = brand;
  return <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} width={112} height={38} />;
}

export function SetupLoading() {
  return <>
    <SetupLogo />
    <div className="skeleton h-11 w-full" />
    <div className="skeleton h-11 w-2/3" />
  </>;
}
