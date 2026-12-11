import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/ui/project-context", () => ({ selectedProject: () => "project-a", rememberProject: vi.fn() }));
import { TrimInEditor } from "./trim-in-editor";

let view: ReactTestRenderer;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); push.mockReset(); });
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); });

it("opens a clip that came from the Editor where it already is, selected", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { view = create(<TrimInEditor assetId="ast_long" fromClip={{ assetId: "ast_long", clipId: "clip_9" }} />); });
  expect(view.root.findByType("button").children.join("")).toBe("Trim it in the Editor");
  await act(async () => { view.root.findByType("button").props.onClick(); });
  expect(fetcher).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith("/editor?project=project-a&clip=clip_9");
});

it("puts any other clip in the edit, then opens the Editor on it", async () => {
  const fetcher = vi.fn(async () => Response.json({ projectId: "project-a", projectTitle: "A short", shotId: "shot-7" }));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { view = create(<TrimInEditor assetId="ast_long" short />); });
  expect(view.root.findByType("button").children.join("")).toBe("Open it in the Editor");
  await act(async () => { view.root.findByType("button").props.onClick(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(JSON.parse(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ action: "add-clip", assetId: "ast_long", projectId: "project-a" });
  expect(push).toHaveBeenCalledWith("/editor?project=project-a&shot=shot-7");
});
