import type { JSX } from "@solidjs/web";
import {
  Tabs as UiTabs,
  TabsList as UiTabsList,
  TabsPanel as UiTabsPanel,
  TabsTab as UiTabsTab,
} from "@ui-sdk/solid/tabs";

export interface TabsProps {
  value?: string | null;
  defaultValue?: string;
  onValueChange?: (value: string | null) => void;
  orientation?: "horizontal" | "vertical";
  class?: string;
  children?: JSX.Element;
}

export function Tabs(props: TabsProps): JSX.Element {
  return (
    <UiTabs
      value={props.value}
      defaultValue={props.defaultValue}
      onValueChange={(next) => props.onValueChange?.(next)}
      orientation={props.orientation}
      class={props.class}
    >
      {props.children}
    </UiTabs>
  );
}

export interface TabsListProps {
  "aria-label"?: string;
  class?: string;
  children?: JSX.Element;
}

export function TabsList(props: TabsListProps): JSX.Element {
  return (
    <UiTabsList
      aria-label={props["aria-label"]}
      class={`flex items-center gap-1 overflow-x-auto rounded-none border border-zinc-800 bg-zinc-950 p-1 font-mono ${props.class ?? ""}`}
    >
      {props.children}
    </UiTabsList>
  );
}

export interface TabsTabProps {
  value: string;
  disabled?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function TabsTab(props: TabsTabProps): JSX.Element {
  return (
    <UiTabsTab
      value={props.value}
      disabled={props.disabled}
      class={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-none border border-transparent px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-400 transition-colors duration-150 hover:border-zinc-800 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 data-selected:border-zinc-50 data-selected:bg-zinc-50 data-selected:text-zinc-950 data-disabled:cursor-not-allowed data-disabled:opacity-50 ${props.class ?? ""}`}
    >
      {props.children}
    </UiTabsTab>
  );
}

export interface TabsPanelProps {
  value: string;
  keepMounted?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function TabsPanel(props: TabsPanelProps): JSX.Element {
  return (
    <UiTabsPanel value={props.value} keepMounted={props.keepMounted} class={props.class}>
      {props.children}
    </UiTabsPanel>
  );
}
