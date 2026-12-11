import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ControlledVideo, MediaSoundContext, useScreenSound } from "./player-controls";

type FakeVideo = { muted: boolean; volume: number; paused: boolean; currentTime: number; duration: number; play: () => Promise<void>; pause: () => void; addEventListener: () => void; removeEventListener: () => void };
let videos: FakeVideo[];
let view: ReactTestRenderer;
const store = new Map<string, string>();

function Screen({ src }: { src: string }) {
  const sound = useScreenSound("riff.test.sound");
  return <MediaSoundContext.Provider value={sound}><ControlledVideo src={src} label="Draft clip" /></MediaSoundContext.Provider>;
}
const mount = async (src: string) => {
  await act(async () => {
    view = create(<Screen src={src} />, { createNodeMock: element => {
      if (element.type !== "video") return null;
      // A real element keeps a muted it was given and comes up unmuted only by the attribute, so a fresh one starts unmuted here.
      const video: FakeVideo = { muted: false, volume: 1, paused: true, currentTime: 0, duration: 8, play: async () => { video.paused = false; }, pause: () => { video.paused = true; }, addEventListener: () => undefined, removeEventListener: () => undefined };
      videos.push(video);
      return video;
    } });
  });
};
const button = (name: string) => view.root.findAll(node => node.type === "button" && node.props["aria-label"] === name)[0];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store.clear();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } } });
  videos = [];
});
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); });

it("starts muted and stays muted when a new take loads or plays again", async () => {
  await mount("/api/media/take-1");
  expect(videos[0]!.muted).toBe(true);
  await act(async () => view.update(<Screen src="/api/media/take-2" />));
  expect(videos.at(-1)!.muted).toBe(true);
  await act(async () => { button("Play draft clip")!.props.onClick(); });
  expect(videos.at(-1)!.muted).toBe(true);
});

it("gives every player a row of controls: play, seek, mute, volume", async () => {
  await mount("/api/media/take-1");
  for (const name of ["Play draft clip", "Unmute draft clip"]) expect(button(name)).toBeTruthy();
  const ranges = view.root.findAll(node => node.type === "input" && node.props.type === "range").map(node => node.props["aria-label"]);
  expect(ranges).toEqual(["Seek draft clip", "Volume draft clip"]);
});

it("remembers the person's own unmute for the screen, and only that changes it", async () => {
  await mount("/api/media/take-1");
  await act(async () => { button("Unmute draft clip")!.props.onClick(); });
  expect(videos.at(-1)!.muted).toBe(false);
  expect(JSON.parse(store.get("riff.test.sound")!)).toEqual({ muted: false, volume: 1 });
  await act(async () => view.update(<Screen src="/api/media/take-2" />));
  expect(videos.at(-1)!.muted).toBe(false);
  await act(async () => view.unmount());
  await mount("/api/media/take-3");
  expect(videos.at(-1)!.muted).toBe(false);
  // Volume at zero mutes; moving it up again is a choice to hear it.
  const volume = () => view.root.findAll(node => node.type === "input" && node.props["aria-label"] === "Volume draft clip")[0]!;
  await act(async () => { volume().props.onChange({ target: { value: "0" } }); });
  expect(videos.at(-1)!.muted).toBe(true);
  await act(async () => { volume().props.onChange({ target: { value: "0.4" } }); });
  expect(videos.at(-1)).toMatchObject({ muted: false, volume: 0.4 });
});
