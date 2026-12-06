import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { PageControls, useCursorPages } from "./page-controls";

function Probe({ resetKey = "" }: { resetKey?: string }) {
  const pager = useCursorPages(resetKey);
  return (
    <div
      data-page={pager.page}
      data-cursor={pager.cursor ?? ""}
      data-prev={pager.hasPrev ? "1" : "0"}
      data-next={pager.hasNext ? "1" : "0"}
    >
      <button type="button" onClick={() => pager.accept("c1")}>
        accept
      </button>
      <button type="button" onClick={pager.goNext}>
        next
      </button>
      <button type="button" onClick={pager.goPrev}>
        prev
      </button>
      <PageControls
        page={pager.page}
        hasPrev={pager.hasPrev}
        hasNext={pager.hasNext}
        onPrev={pager.goPrev}
        onNext={pager.goNext}
      />
    </div>
  );
}

describe("useCursorPages", () => {
  it("walks next and previous over stored cursors", async () => {
    let view!: ReactTestRenderer;
    await act(async () => {
      view = create(<Probe />);
    });
    const root = () => view.root.findByType("div").props;
    expect(root()["data-page"]).toBe(1);
    expect(root()["data-prev"]).toBe("0");
    expect(root()["data-next"]).toBe("0");
    await act(async () => {
      view.root.findAllByType("button")[0]!.props.onClick();
    });
    expect(root()["data-next"]).toBe("1");
    await act(async () => {
      view.root.findAllByType("button")[1]!.props.onClick();
    });
    expect(root()["data-page"]).toBe(2);
    expect(root()["data-cursor"]).toBe("c1");
    expect(root()["data-prev"]).toBe("1");
    await act(async () => {
      view.root.findAllByType("button")[2]!.props.onClick();
    });
    expect(root()["data-page"]).toBe(1);
    expect(root()["data-cursor"]).toBe("");
  });
});
