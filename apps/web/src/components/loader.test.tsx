import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vite-plus/test";

import Loader from "./loader";

describe("Solid 2 UI test harness", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the Loader component in happy-dom", () => {
    const { getByRole, getByText } = render(() => <Loader />);

    const status = getByRole("status");
    expect(status).toBeTruthy();
    expect(getByText("Loading").textContent).toBe("Loading");
  });

  it("supports Solid 2 reactive signals and DOM events", async () => {
    function Counter() {
      const [count, setCount] = createSignal(0);
      return (
        <button type="button" onClick={() => setCount((value) => value + 1)}>
          Count: {count()}
        </button>
      );
    }

    const { getByRole } = render(() => <Counter />);
    const button = getByRole("button");

    expect(button.textContent).toBe("Count: 0");
    await fireEvent.click(button);
    expect(button.textContent).toBe("Count: 1");
  });
});
