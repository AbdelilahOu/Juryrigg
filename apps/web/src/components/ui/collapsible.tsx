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
      class={`group inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-800/90 bg-neutral-900/90 px-2.5 py-1.5 text-xs font-medium tracking-tight text-neutral-300 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)] transition-colors hover:border-neutral-700 hover:bg-neutral-800/80 hover:text-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 ${props.class ?? ""}`}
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
