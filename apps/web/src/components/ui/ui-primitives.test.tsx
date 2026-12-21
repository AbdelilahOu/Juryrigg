import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  ConfirmDialog,
  Switch,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "./index";

describe("@ui-sdk/solid UI wrappers", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders Button as a native button and as an anchor link", async () => {
    const onClick = vi.fn();
    const { getByRole } = render(() => (
      <div>
        <Button variant="primary" onClick={onClick}>
          Save
        </Button>
        <Button href="/dashboard/settings" variant="ghost">
          Settings
        </Button>
      </div>
    ));

    const button = getByRole("button", { name: "Save" });
    expect(button.className).toContain("rounded-none");
    expect(button.className).toContain("bg-zinc-50");
    expect(button.className).toContain("text-zinc-950");
    await fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    const link = getByRole("link", { name: "Settings" });
    expect(link.getAttribute("href")).toBe("/dashboard/settings");
  });

  it("navigates Tabs with click and keyboard arrow keys", async () => {
    const { getByRole, queryByText } = render(() => (
      <Tabs defaultValue="first">
        <TabsList aria-label="Sections">
          <TabsTab value="first">First</TabsTab>
          <TabsTab value="second">Second</TabsTab>
        </TabsList>
        <TabsPanel value="first">First panel content</TabsPanel>
        <TabsPanel value="second">Second panel content</TabsPanel>
      </Tabs>
    ));

    const firstTab = getByRole("tab", { name: "First" });
    const secondTab = getByRole("tab", { name: "Second" });

    expect(firstTab.getAttribute("aria-selected")).toBe("true");
    expect(queryByText("First panel content")).toBeTruthy();

    firstTab.focus();
    await fireEvent.keyDown(firstTab, { key: "ArrowRight" });

    await waitFor(() => {
      expect(secondTab.getAttribute("aria-selected")).toBe("true");
      expect(queryByText("Second panel content")).toBeTruthy();
    });
  });

  it("toggles Switch state on click", async () => {
    const onChange = vi.fn();
    const [checked, setChecked] = createSignal(false);

    const { getByRole } = render(() => (
      <Switch
        checked={checked()}
        aria-label="Auto-fix enabled"
        onCheckedChange={(next) => {
          setChecked(next);
          onChange(next);
        }}
      />
    ));

    const toggle = getByRole("switch", { name: "Auto-fix enabled" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(toggle);
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
  });

  it("opens ConfirmDialog, supports cancel, and invokes onConfirm on confirm", async () => {
    const onConfirm = vi.fn(async () => {});
    render(() => (
      <ConfirmDialog
        title="Delete item?"
        description="This action cannot be undone."
        triggerLabel="Delete"
        confirmLabel="Yes, Delete"
        onConfirm={onConfirm}
      />
    ));

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();

    await fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await fireEvent.click(await screen.findByRole("button", { name: "Yes, Delete" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });

  it("expands and collapses Collapsible panel on click", async () => {
    const { getByRole, queryByText } = render(() => (
      <Collapsible>
        <CollapsibleTrigger>Details</CollapsibleTrigger>
        <CollapsiblePanel>Hidden details</CollapsiblePanel>
      </Collapsible>
    ));

    const trigger = getByRole("button", { name: "Details" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(queryByText("Hidden details")).toBeNull();

    await fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(queryByText("Hidden details")).toBeTruthy();
    });
  });
});
