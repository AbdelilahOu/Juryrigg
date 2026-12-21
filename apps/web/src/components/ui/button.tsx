import type { JSX } from "@solidjs/web";
import { Button as UiButton } from "@ui-sdk/solid/button";
import { omit, Show } from "solid-js";

export type ButtonVariant = "primary" | "secondary" | "danger" | "violet" | "ghost";
export type ButtonSize = "sm" | "md";

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  focusableWhenDisabled?: boolean;
  pendingAnnouncement?: string;
  href?: string;
  target?: string;
  rel?: string;
  "aria-label"?: string;
  "aria-current"?: JSX.AriaAttributes["aria-current"];
  "aria-describedby"?: string;
  class?: string;
  onClick?: (event: MouseEvent) => Promise<void> | void;
  children?: JSX.Element;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-indigo-400/30 bg-indigo-600 text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_1px_2px_rgba(0,0,0,0.45)] hover:bg-indigo-500 focus-visible:outline-indigo-400",
  secondary:
    "border border-neutral-800 bg-neutral-900/90 text-neutral-200 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] hover:border-neutral-700 hover:bg-neutral-800/90 hover:text-neutral-100 focus-visible:outline-indigo-400",
  danger:
    "border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:border-rose-500/45 hover:bg-rose-500/20 hover:text-rose-200 focus-visible:outline-rose-400",
  violet:
    "border border-violet-500/35 bg-violet-500/15 text-violet-200 hover:border-violet-400/50 hover:bg-violet-500/25 hover:text-violet-100 focus-visible:outline-violet-400",
  ghost:
    "border border-transparent bg-transparent text-neutral-400 hover:bg-white/[0.05] hover:text-neutral-100 focus-visible:outline-indigo-400",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-sm",
};

const BASE_CLASSES =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium tracking-tight transition-all duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-disabled:active:scale-100 data-pending:cursor-wait data-pending:opacity-75";

export function Button(props: ButtonProps): JSX.Element {
  const rest = omit(props, "variant", "size", "href", "target", "rel", "class", "children");
  const variant = () => props.variant ?? "secondary";
  const size = () => props.size ?? "md";
  const combinedClass = () =>
    `${BASE_CLASSES} ${VARIANT_CLASSES[variant()]} ${SIZE_CLASSES[size()]} ${props.class ?? ""}`;

  return (
    <Show
      when={props.href !== undefined}
      fallback={
        <UiButton {...rest} class={combinedClass()}>
          {props.children}
        </UiButton>
      }
    >
      <UiButton
        {...rest}
        class={combinedClass()}
        render={(renderProps) => (
          <a {...renderProps} href={props.href} target={props.target} rel={props.rel}>
            {props.children}
          </a>
        )}
      />
    </Show>
  );
}
