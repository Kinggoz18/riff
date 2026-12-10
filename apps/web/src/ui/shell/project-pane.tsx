"use client";

import { offerUndo } from "../undo";
import dynamic from "next/dynamic";
import { useEffect, useId, useState, type ReactNode } from "react";
import { LOOK_BIBLE_KEYS, LOOK_PRESETS, STYLE_PACKS, styleProfile, MAX_ALWAYS_PINS, WORLD_FIELD_MAX, alwaysPinCount, type LookBible, type LookMemory, type PlaceBible, type PropItem, type ProjectMemory, type CastItem, type CastKind, type Pin } from "@riff/core";
import { getJson } from "@/settings/api";
import { useProject } from "../use-project";
import { Select } from "../select";

const SceneStills = dynamic(() => import("../planner/scene-stills").then(module => module.SceneStills));

type Tab = "cast" | "look" | "world" | "assets";
const TABS: Array<{ id: Tab; label: string }> = [{ id: "cast", label: "Cast" }, { id: "look", label: "Look" }, { id: "world", label: "World" }, { id: "assets", label: "Assets" }];

type Source = { id: string; name: string; kind: CastKind; sheetAssetId: string | null; viewAssetIds: string[]; description: string; from: "reference" | "avatar" };

/** The project memory, shown the same way in every tool: Cast, Look, World and the project's assets. */
export function ProjectPane({ projectId, assets }: { projectId: string | null; assets?: ReactNode }) {
  const [tab, setTab] = useState<Tab>(assets ? "assets" : "cast");
  const { memory, state, note, save } = useProject(projectId);
  const id = useId();
  const unavailable = !projectId || state === "loading" ? <p className="pane-note" role="status">Loading…</p> : <p className="pane-note" role="alert">The project could not be loaded. Reload the page.</p>;
  if (!assets && (!projectId || state === "loading" || state === "error" || !memory)) return unavailable;
  const pins = memory ? alwaysPinCount(memory) : 0;
  return (
    <div className="project-pane">
      <div role="tablist" aria-label="Project memory" className="pane-tabs">
        {TABS.map(t => (
          <button key={t.id} type="button" role="tab" id={`${id}-${t.id}`} aria-selected={tab === t.id} aria-controls={`${id}-panel`} className={tab === t.id ? "pane-tab pane-tab-on" : "pane-tab"} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {note ? <p className="pane-note" role="status">{note}</p> : null}
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className="pane-panel">
        {tab === "assets" && assets ? assets : memory ? <>
          {tab === "cast" ? <CastTab projectId={projectId} cast={memory.cast} save={cast => save({ cast })} pins={pins} /> : null}
          {tab === "look" ? <LookTab look={memory.look} save={look => save({ look })} pins={pins} /> : null}
          {tab === "world" ? <><SceneStills value={memory.sceneReferences} notes={memory.sceneNotes} onChange={sceneReferences => { void save({ sceneReferences }); }} /><WorldTab scene={memory.scene} saveScene={scene => save({ scene })} rules={memory.rules} save={rules => save({ rules })} pins={pins} /><PlacesAndProps places={memory.places ?? []} props={memory.props ?? []} savePlaces={places => save({ places })} saveProps={props => save({ props })} /></> : null}
          {tab === "assets" ? <AssetsTab cast={memory.cast} add={item => save({ cast: [...memory.cast, item] })} saveCast={next => save({ cast: next })} /> : null}
        </> : unavailable}
      </div>
    </div>
  );
}

function PinButton({ pin, onChange, full, label }: { pin: Pin; onChange: (pin: Pin) => void; full: boolean; label: string }) {
  const always = pin === "always";
  return (
    <button type="button" className="pin-toggle" aria-pressed={always} aria-label={`${label}: ${always ? "always used" : "used when named"}`} disabled={!always && full} title={!always && full ? `At most ${MAX_ALWAYS_PINS} items can always be used.` : undefined} onClick={() => onChange(always ? "named" : "always")}>
      {always ? "Always" : "When named"}
    </button>
  );
}

type CastVoice = { castId: string; assetId: string | null; durationMs: number; words: string; by: "approved" | "person" | null };

/**
 * A person's saved voice: the sample cut from the first line you approved, kept with them in the Library so they sound
 * the same in every plan and project. It can be played, replaced with a sound from Assets, or removed.
 */
function SavedVoice({ projectId, item, voice, sounds, onChange }: { projectId: string; item: CastItem; voice: CastVoice | undefined; sounds: Array<{ id: string; name: string }>; onChange: (items: CastVoice[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What is being saved, then that it was: a sound or the words save at once, so the line under them says so.
  const [said, setSaid] = useState<{ remove: boolean; done: boolean } | null>(null);
  useEffect(() => {
    if (!said?.done) return;
    const timer = setTimeout(() => setSaid(null), 4000);
    return () => clearTimeout(timer);
  }, [said]);
  const send = async (patch: { assetId?: string | null; words?: string }) => {
    const remove = patch.assetId === null;
    setBusy(true); setProblem(null); setSaid({ remove, done: false });
    const res = await fetch("/api/planner/cast-voices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId, castId: item.id, ...patch }) }).catch(() => null);
    const data = res ? await res.json().catch(() => null) as { items?: CastVoice[]; message?: string; hint?: string } | null : null;
    setBusy(false);
    if (res?.ok && data?.items) { onChange(data.items); setSaid({ remove, done: true }); }
    else { setSaid(null); setProblem([data?.message ?? "The voice could not be saved.", data?.hint].filter(Boolean).join(" ")); }
  };
  return <div className="pane-voice" data-cast-voice={item.id}>
    <p className="label text-xs text-muted">Saved voice</p>
    {voice?.assetId
      ? <audio controls preload="none" className="w-full" src={`/api/media/${voice.assetId}`} aria-label={`${item.name}'s saved voice, ${(voice.durationMs / 1000).toFixed(1)} seconds`} />
      : <p className="pane-note">None yet. The first line of theirs you approve is kept as their voice, for every plan and project.</p>}
    <label className="pane-label" htmlFor={`voice-words-${item.id}`}><span className="label">How they sound</span>
      <textarea id={`voice-words-${item.id}`} key={voice?.words ?? ""} className="field pane-field pane-voice-words" rows={2} defaultValue={voice?.words ?? ""} maxLength={240} disabled={busy} placeholder="Accent, age, pitch, pace"
        onBlur={e => { const words = e.target.value.trim(); if (words !== (voice?.words ?? "")) void send({ words }); }} />
    </label>
    {sounds.length || voice?.assetId ? <div className="pane-voice-actions">
      {sounds.length ? <Select id={`voice-replace-${item.id}`} ariaLabel={`Replace ${item.name}'s voice with a sound from Assets`} value="" emptyLabel={voice?.assetId ? "Replace with a sound…" : "Use a sound from Assets…"} disabled={busy}
        options={[{ value: "", label: voice?.assetId ? "Replace with a sound…" : "Use a sound from Assets…" }, ...sounds.map(row => ({ value: row.id, label: row.name }))]}
        onChange={value => { if (value) void send({ assetId: value }); }} /> : null}
      {voice?.assetId ? <button type="button" className="pane-link" disabled={busy} aria-busy={busy && said?.remove === true || undefined} aria-label={`Remove ${item.name}'s saved voice`} onClick={() => void send({ assetId: null })}>{busy && said?.remove ? "Removing…" : "Remove saved voice"}</button> : null}
    </div> : null}
    {said && (said.done || !said.remove) ? <p className="pane-note" role="status">{!said.done ? "Saving…" : said.remove ? "Removed." : "Saved."}</p> : null}
    {problem ? <p className="pane-note" role="alert">{problem}</p> : null}
  </div>;
}

function CastTab({ projectId, cast, save, pins }: { projectId: string | null; cast: CastItem[]; save: (c: CastItem[]) => Promise<boolean>; pins: number }) {
  const [saved, setSaved] = useState<CastVoice[]>([]);
  const [sounds, setSounds] = useState<Array<{ id: string; name: string }>>([]);
  const castKey = cast.filter(item => item.kind !== "product").map(item => `${item.id}:${item.sourceId ?? ""}`).join(",");
  useEffect(() => {
    if (!projectId || !castKey) return;
    let live = true;
    void getJson<{ items: CastVoice[] }>(`/api/planner/cast-voices?projectId=${encodeURIComponent(projectId)}`).then(got => { if (live && got.ok) setSaved(got.data.items); });
    void getJson<{ items: Array<{ id: string; name: string }> }>("/api/library/audio?limit=100").then(got => { if (live && got.ok) setSounds(got.data.items); });
    return () => { live = false; };
  }, [projectId, castKey]);
  const full = pins >= MAX_ALWAYS_PINS;
  // Each person keeps one voice for spoken lines: one of the voices on offer, or a typed name when the speech model takes any.
  const [voices, setVoices] = useState<string[]>([]);
  const [typed, setTyped] = useState(false);
  const people = cast.some(item => item.kind === "person");
  useEffect(() => {
    if (!people) return;
    let live = true;
    void getJson<{ items: string[]; typed?: boolean }>("/api/planner/voices").then(got => { if (live && got.ok) { setVoices(got.data.items); setTyped(got.data.typed === true); } });
    return () => { live = false; };
  }, [people]);
  if (!cast.length) return <p className="pane-note">No one yet. Add a person, product or creature from Assets and Riff keeps them the same in every shot.</p>;
  return (
    <ul className="pane-list">
      {cast.map(item => (
        <li key={item.id} className="pane-item">
          <p className="pane-item-name">{item.name} <span className="pane-item-kind">{item.kind}</span></p>
          {item.missing ? <p className="pane-note" role="status">Missing. The picture was deleted. Remove it, or add the cast member again from Assets.</p> : null}
          <label className="sr-only" htmlFor={`desc-${item.id}`}>{`Description of ${item.name}`}</label>
          <input id={`desc-${item.id}`} className="field pane-field" defaultValue={item.description} placeholder="One line about them" onBlur={e => { if (e.target.value !== item.description) void save(cast.map(c => c.id === item.id ? { ...c, description: e.target.value } : c)); }} />
          {item.kind === "person" ? <><label className="sr-only" htmlFor={`wear-${item.id}`}>{`What ${item.name} wears`}</label>
          <input id={`wear-${item.id}`} className="field pane-field" defaultValue={item.wardrobe ?? ""} maxLength={WORLD_FIELD_MAX} placeholder="What they wear in every shot" onBlur={e => { if (e.target.value !== (item.wardrobe ?? "")) void save(cast.map(c => c.id === item.id ? { ...c, wardrobe: e.target.value } : c)); }} /></> : null}
          {item.kind !== "product" ? <fieldset className="pane-voice-group" data-cast-voices={item.id}>
            <legend>Voice</legend>
            {item.kind === "person" && (voices.length || typed) ? <p className="label text-xs text-muted">Voice for spoken lines</p> : null}
            {item.kind === "person" && voices.length ? <Select id={`voice-${item.id}`} ariaLabel={`${item.name}'s voice for spoken lines`} value={item.voiceId ?? ""} emptyLabel="Default voice"
            options={[{ value: "", label: "Default voice" }, ...[...new Set([...voices, ...(item.voiceId ? [item.voiceId] : [])])].map(voice => ({ value: voice, label: voice.replace(/_/g, " ") }))]}
            onChange={value => void save(cast.map(c => c.id === item.id ? { ...c, voiceId: value } : c))} /> : null}
            {item.kind === "person" && typed ? <><label className="sr-only" htmlFor={`voice-name-${item.id}`}>{`${item.name}'s voice for spoken lines, by name`}</label>
          <input id={`voice-name-${item.id}`} key={item.voiceId ?? ""} className="field pane-field" defaultValue={item.voiceId ?? ""} maxLength={80} placeholder="Or type a voice name" onBlur={e => { const value = e.target.value.trim(); if (value !== (item.voiceId ?? "")) void save(cast.map(c => c.id === item.id ? { ...c, voiceId: value } : c)); }} /></> : null}
            {projectId ? <SavedVoice projectId={projectId} item={item} voice={saved.find(row => row.castId === item.id)} sounds={sounds} onChange={setSaved} /> : null}
          </fieldset> : null}
          <div className="pane-actions pane-foot">
            <PinButton pin={item.pin} full={full} label={item.name} onChange={pin => void save(cast.map(c => c.id === item.id ? { ...c, pin } : c))} />
            <button type="button" className="pane-link" onClick={() => void save(cast.filter(c => c.id !== item.id)).then(ok => { if (ok !== false) offerUndo(`${item.name} removed from the cast.`, () => save(cast)); })}>{`Remove ${item.name}`}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function LookTab({ look, save }: { look: LookMemory; save: (look: LookMemory) => Promise<boolean>; pins: number }) {
  return <div className="pane-form">
    <label className="pane-label"><span className="label">Style pack</span><Select id="project-style" value={look.stylePackId ?? ""} options={[{ value: "", label: "No pack" }, ...STYLE_PACKS.map(pack => ({ value: pack.id, label: pack.label }))]} onChange={stylePackId => void save({ ...look, stylePackId: stylePackId || null })} /></label>
    {/* A drawn, painted, rendered or clay pack is the look: lens looks and Photoreal do not apply to it (its style record). */}
    {styleProfile(look.stylePackId).lensLooks ? <>
    <label className="pane-label"><span className="label">Look preset</span><Select id="project-look" value={look.lookPresetId ?? ""} options={[{ value: "", label: "No preset" }, ...LOOK_PRESETS.map(preset => ({ value: preset.id, label: preset.label }))]} onChange={lookPresetId => void save({ ...look, lookPresetId: lookPresetId || null })} /></label>
    <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={look.photoreal} onChange={e => void save({ ...look, photoreal: e.target.checked })} />Photoreal</label>
    </> : <p className="text-muted" data-style-own-look="">This style draws its own look, so lens looks and Photoreal do not apply.</p>}
    <label className="pane-label"><span className="label">Notes</span><textarea className="field pane-field" defaultValue={look.notes} onBlur={e => { if (e.target.value !== look.notes) void save({ ...look, notes: e.target.value }); }} /></label>
    <fieldset className="pane-form">
      <legend className="label">The look of the whole short</legend>
      {LOOK_BIBLE_KEYS.map(key => <label key={key} className="pane-label"><span className="label">{LOOK_LABELS[key]}</span><input className="field pane-field" defaultValue={look.bible?.[key] ?? ""} maxLength={WORLD_FIELD_MAX} placeholder={LOOK_HINTS[key]} onBlur={e => { if (e.target.value !== (look.bible?.[key] ?? "")) void save({ ...look, bible: { ...EMPTY_BIBLE, ...look.bible, [key]: e.target.value } }); }} /></label>)}
    </fieldset>
  </div>;
}

const EMPTY_BIBLE: LookBible = { palette: "", lens: "", light: "", texture: "", grade: "" };
const LOOK_LABELS: Record<keyof LookBible, string> = { palette: "Colours", lens: "Lenses", light: "Light", texture: "Texture", grade: "Grade" };
const LOOK_HINTS: Record<keyof LookBible, string> = { palette: "Slate greys with one warm accent", lens: "35mm wide, 85mm for faces", light: "Soft window light", texture: "Fine film grain", grade: "Cool, warming at the end" };

/** Each place's dressing, time and weather, and the props that keep their look: written once, used in every shot. */
function PlacesAndProps({ places, props, savePlaces, saveProps }: { places: PlaceBible[]; props: PropItem[]; savePlaces: (p: PlaceBible[]) => Promise<boolean>; saveProps: (p: PropItem[]) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const [dressing, setDressing] = useState("");
  const [propName, setPropName] = useState("");
  const [propLook, setPropLook] = useState("");
  const field = (place: PlaceBible, key: "dressing" | "time" | "weather" | "sound", label: string) => <label className="pane-label"><span className="label">{label}</span><input className="field pane-field" defaultValue={place[key] ?? ""} maxLength={WORLD_FIELD_MAX} onBlur={e => { if (e.target.value !== (place[key] ?? "")) void savePlaces(places.map(p => p.name === place.name ? { ...p, [key]: e.target.value } : p)); }} /></label>;
  return (
    <div className="pane-form">
      <p className="label">Places</p>
      <ul className="pane-list">
        {places.map(place => (
          <li key={place.name} className="pane-item">
            <p className="pane-item-name">{place.name}</p>
            {field(place, "dressing", "What is there")}{field(place, "time", "Time of day")}{field(place, "weather", "Weather")}{field(place, "sound", "What you hear")}
            <div className="pane-actions"><button type="button" className="pane-link" onClick={() => void savePlaces(places.filter(p => p.name !== place.name)).then(ok => { if (ok !== false) offerUndo(`${place.name} removed.`, () => savePlaces(places)); })}>{`Remove ${place.name}`}</button></div>
          </li>
        ))}
      </ul>
      <label className="pane-label"><span className="label">New place</span><input className="field pane-field" value={name} placeholder="Harbour" onChange={e => setName(e.target.value)} /></label>
      <label className="pane-label"><span className="label">What is there</span><input className="field pane-field" value={dressing} maxLength={WORLD_FIELD_MAX} placeholder="Fishing boats, rope coils" onChange={e => setDressing(e.target.value)} /></label>
      <button type="button" className="btn-outline cut-sm pane-add" disabled={!name.trim() || !dressing.trim()} onClick={() => void savePlaces([...places, { name: name.trim(), dressing: dressing.trim(), time: "", weather: "" }]).then(ok => { if (ok) { setName(""); setDressing(""); } })}>Add place</button>
      <p className="label">Props</p>
      <ul className="pane-list">
        {props.map(item => (
          <li key={item.name} className="pane-item">
            <label className="pane-label"><span className="label">{item.name}</span><input className="field pane-field" defaultValue={item.look} maxLength={WORLD_FIELD_MAX} onBlur={e => { if (e.target.value.trim() && e.target.value !== item.look) void saveProps(props.map(p => p.name === item.name ? { ...p, look: e.target.value } : p)); }} /></label>
            <div className="pane-actions"><button type="button" className="pane-link" onClick={() => void saveProps(props.filter(p => p.name !== item.name)).then(ok => { if (ok !== false) offerUndo(`${item.name} removed.`, () => saveProps(props)); })}>{`Remove ${item.name}`}</button></div>
          </li>
        ))}
      </ul>
      <label className="pane-label"><span className="label">New prop</span><input className="field pane-field" value={propName} placeholder="Ring box" onChange={e => setPropName(e.target.value)} /></label>
      <label className="pane-label"><span className="label">How it looks</span><input className="field pane-field" value={propLook} maxLength={WORLD_FIELD_MAX} placeholder="Navy velvet with a gold clasp" onChange={e => setPropLook(e.target.value)} /></label>
      <button type="button" className="btn-outline cut-sm pane-add" disabled={!propName.trim() || !propLook.trim()} onClick={() => void saveProps([...props, { name: propName.trim(), look: propLook.trim() }]).then(ok => { if (ok) { setPropName(""); setPropLook(""); } })}>Add prop</button>
    </div>
  );
}

function WorldTab({ scene, saveScene, rules, save, pins }: { scene: ProjectMemory["scene"]; saveScene: (scene: ProjectMemory["scene"]) => Promise<boolean>; rules: Array<{ id: string; text: string; pin: Pin }>; save: (r: Array<{ id: string; text: string; pin: Pin }>) => Promise<boolean>; pins: number }) {
  const [text, setText] = useState("");
  const full = pins >= MAX_ALWAYS_PINS;
  async function add() {
    const t = text.trim();
    if (!t) return;
    if (await save([...rules, { id: `rule_${Date.now().toString(36)}`, text: t, pin: full ? "named" : "always" }])) setText("");
  }
  return (
    <div className="pane-form">
      <label className="pane-label"><span className="label">Setting</span><textarea className="field pane-field" defaultValue={scene?.setting ?? ""} onBlur={e => { if (e.target.value !== (scene?.setting ?? "")) void saveScene({ setting: e.target.value, lighting: scene?.lighting ?? "", props: scene?.props ?? "", colours: scene?.colours ?? "", camera: scene?.camera ?? "" }); }} /></label>
      <ul className="pane-list">
        {rules.map(r => (
          <li key={r.id} className="pane-item">
            <p>{r.text}</p>
            <div className="pane-actions">
              <PinButton pin={r.pin} full={full} label={r.text} onChange={pin => void save(rules.map(x => x.id === r.id ? { ...x, pin } : x))} />
              <button type="button" className="pane-link" onClick={() => void save(rules.filter(x => x.id !== r.id)).then(ok => { if (ok !== false) offerUndo("Rule removed.", () => save(rules)); })}>{`Remove rule: ${r.text}`}</button>
            </div>
          </li>
        ))}
      </ul>
      <label className="pane-label">
        <span className="label">Add a rule</span>
        <input className="field pane-field" value={text} placeholder="No visible logos" onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
      </label>
      <button type="button" className="btn-outline cut-sm pane-add" disabled={!text.trim()} onClick={() => void add()}>Add rule</button>
    </div>
  );
}

function AssetsTab({ cast, add, saveCast }: { cast: CastItem[]; add: (item: CastItem) => Promise<boolean>; saveCast: (cast: CastItem[]) => Promise<boolean> }) {
  const [rows, setRows] = useState<Source[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      getJson<{ items: Array<{ id: string; name: string; kind: string; notes: string; assetIds: string[] }> }>("/api/library/references?limit=50", { signal: controller.signal }),
      getJson<{ items: Array<{ id: string; name: string; look: string; views: Array<{ assetId: string }> }> }>("/api/library/avatars?limit=50", { signal: controller.signal }),
    ]).then(([refs, avatars]) => {
      if (controller.signal.aborted) return;
      if (!refs.ok && !avatars.ok) { setFailed(true); return; }
      const fromRefs = (refs.ok ? refs.data.items : []).filter(r => r.kind === "character" || r.kind === "object").map((r): Source => ({ id: r.id, name: r.name, kind: r.kind === "object" ? "product" : "person", sheetAssetId: r.assetIds[0] ?? null, viewAssetIds: r.assetIds.slice(1), description: r.notes, from: "reference" }));
      const fromAvatars = (avatars.ok ? avatars.data.items : []).map((a): Source => ({ id: a.id, name: a.name, kind: "person", sheetAssetId: a.views[0]?.assetId ?? null, viewAssetIds: a.views.slice(1).map(v => v.assetId), description: a.look, from: "avatar" }));
      setRows([...fromAvatars, ...fromRefs]);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  if (failed) return <p className="pane-note" role="alert">Assets could not be loaded. Reload the page.</p>;
  if (!rows) return <p className="pane-note" role="status">Loading…</p>;
  if (!rows.length) return <p className="pane-note">Nothing to add yet. Upload a person or product in Assets first.</p>;
  return (
    <ul className="pane-list">
      {rows.map(row => {
        const inCast = cast.some(c => c.sourceId === row.id);
        return (
          <li key={`${row.from}-${row.id}`} className="pane-item">
            <p className="pane-item-name">{row.name} <span className="pane-item-kind">{row.from === "avatar" ? "avatar" : row.kind}</span></p>
            {inCast ? <div className="pane-actions">
              <span className="pane-item-kind" role="status">In cast</span>
              <button type="button" className="pane-link" onClick={() => void saveCast(cast.filter(c => c.sourceId !== row.id)).then(ok => { if (ok !== false) offerUndo(`${row.name} removed from the cast.`, () => saveCast(cast)); })}>{`Remove ${row.name} from cast`}</button>
            </div> : <button type="button" className="btn-outline cut-sm pane-add" onClick={() => void add({ id: `cast_${row.id}`, name: row.name, kind: row.kind, sourceId: row.id, references: [{ source: { type: row.from, id: row.id }, role: "identity", strength: 1, character: row.name }], sheetAssetId: row.sheetAssetId, viewAssetIds: row.viewAssetIds, description: row.description.slice(0, 200), pin: "named", identityAssets: [] })}>
              {`+ Add ${row.name} to cast`}
            </button>}
          </li>
        );
      })}
    </ul>
  );
}
