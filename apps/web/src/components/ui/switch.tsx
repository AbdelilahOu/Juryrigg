import type { JSX } from "@solidjs/web";
import { Switch as UiSwitch, SwitchThumb as UiSwitchThumb } from "@ui-sdk/solid/switch";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  name?: string;
  value?: string;
  "aria-label"?: string;
  "aria-busy"?: JSX.AriaAttributes["aria-busy"];
  class?: string;
}

export function Switch(props: SwitchProps): JSX.Element {
  return (
    <UiSwitch
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      onCheckedChange={(next) => props.onCheckedChange?.(next)}
      disabled={props.disabled}
      name={props.name}
      value={props.value}
      aria-label={props["aria-label"]}
      aria-busy={props["aria-busy"]}
      class={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-none border border-zinc-700 bg-zinc-950 p-0.5 transition-colors duration-150 hover:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 data-checked:border-emerald-500/60 data-checked:bg-emerald-500/20 data-disabled:cursor-not-allowed data-disabled:opacity-50 ${props.class ?? ""}`}
    >
      <UiSwitchThumb class="pointer-events-none block h-4.5 w-4.5 rounded-none bg-zinc-400 transition-transform duration-150 data-checked:translate-x-5 data-checked:bg-emerald-400 data-unchecked:translate-x-0" />
    </UiSwitch>
  );
}
