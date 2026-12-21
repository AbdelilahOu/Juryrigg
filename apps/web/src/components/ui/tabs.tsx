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
      class={`flex items-center gap-1 overflow-x-auto rounded-xl border border-neutral-800/90 bg-neutral-950/75 p-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] ${props.class ?? ""}`}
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
      class={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent px-3 py-1.5 text-xs font-medium tracking-tight text-neutral-400 transition-all duration-150 hover:bg-white/[0.04] hover:text-neutral-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 data-selected:border-indigo-500/35 data-selected:bg-indigo-500/15 data-selected:text-indigo-200 data-selected:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] data-disabled:cursor-not-allowed data-disabled:opacity-50 ${props.class ?? ""}`}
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
