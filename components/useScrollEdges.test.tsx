// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { edgeFade, useScrollEdges } from "./useScrollEdges";

// jsdom does no layout: the strip's geometry is set by hand.
function layout(el: HTMLElement, { scrollWidth, clientWidth, scrollLeft }: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
  el.scrollLeft = scrollLeft;
}

function Strip({ wide }: { wide: boolean }) {
  const { attach, edges } = useScrollEdges<HTMLDivElement>();
  return (
    <div
      ref={(el) => {
        if (el) layout(el, { scrollWidth: wide ? 500 : 300, clientWidth: 300, scrollLeft: 0 });
        attach(el);
      }}
      data-testid="strip"
      data-edges={`${edges.start}:${edges.end}`}
    />
  );
}

afterEach(cleanup);

describe("useScrollEdges", () => {
  it("marks the end that has more beyond it, and follows the scroll", () => {
    render(<Strip wide />);
    const strip = screen.getByTestId("strip");
    expect(strip.dataset.edges).toBe("false:true");

    act(() => {
      strip.scrollLeft = 100;
      fireEvent.scroll(strip);
    });
    expect(strip.dataset.edges).toBe("true:true");

    act(() => {
      strip.scrollLeft = 200;
      fireEvent.scroll(strip);
    });
    expect(strip.dataset.edges).toBe("true:false");
  });

  it("picks up a strip that mounts later, as a sheet's content does", () => {
    function Later({ shown }: { shown: boolean }) {
      const { attach, edges } = useScrollEdges<HTMLDivElement>();
      return shown ? (
        <div
          ref={(el) => { if (el) layout(el, { scrollWidth: 500, clientWidth: 300, scrollLeft: 0 }); attach(el); }}
          data-testid="late"
          data-edges={`${edges.start}:${edges.end}`}
        />
      ) : null;
    }
    const { rerender } = render(<Later shown={false} />);
    rerender(<Later shown />);
    expect(screen.getByTestId("late").dataset.edges).toBe("false:true");
  });

  it("marks nothing when everything fits", () => {
    render(<Strip wide={false} />);
    expect(screen.getByTestId("strip").dataset.edges).toBe("false:false");
  });
});

describe("edgeFade", () => {
  it("fades only the ends with more beyond them", () => {
    expect(edgeFade({ start: false, end: false })).toEqual({});
    expect(edgeFade({ start: false, end: true }).maskImage).toBe("linear-gradient(to right, black, black calc(100% - 28px), transparent)");
    expect(edgeFade({ start: true, end: false }).maskImage).toBe("linear-gradient(to right, transparent, black 28px, black)");
  });
});
