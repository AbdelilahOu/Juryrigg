import type { JSX } from "@solidjs/web";
import {
  Collapsible as UiCollapsible,
  CollapsiblePanel as UiCollapsiblePanel,
  CollapsibleTrigger as UiCollapsibleTrigger,
} from "@ui-sdk/solid/collapsible";

export interface CollapsibleProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function Collapsible(props: CollapsibleProps): JSX.Element {
  return (
    <UiCollapsible
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={(next) => props.onOpenChange?.(next)}
      disabled={props.disabled}
      class={props.class}
    >
      {props.children}
    </UiCollapsible>
  );
}

export interface CollapsibleTriggerProps {
  class?: string;
  children?: JSX.Element;
}

export function CollapsibleTrigger(props: CollapsibleTriggerProps): JSX.Element {
  return (
    <UiCollapsibleTrigger
      class={`group inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-300 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 ${props.class ?? ""}`}
    >
      {props.children}
    </UiCollapsibleTrigger>
  );
}

export interface CollapsiblePanelProps {
  keepMounted?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function CollapsiblePanel(props: CollapsiblePanelProps): JSX.Element {
  return (
    <UiCollapsiblePanel keepMounted={props.keepMounted} class={props.class}>
      {props.children}
    </UiCollapsiblePanel>
  );
}
