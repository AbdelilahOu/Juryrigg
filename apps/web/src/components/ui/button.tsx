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
    "border border-zinc-50 bg-zinc-50 text-zinc-950 hover:border-zinc-200 hover:bg-zinc-200 focus-visible:outline-zinc-50",
  secondary:
    "border border-zinc-700 bg-zinc-950 text-zinc-100 hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-50 focus-visible:outline-zinc-300",
  danger:
    "border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-200 focus-visible:outline-rose-400",
  violet:
    "border border-zinc-500 bg-zinc-900 text-zinc-50 hover:border-zinc-300 hover:bg-zinc-800 focus-visible:outline-zinc-300",
  ghost:
    "border border-transparent bg-transparent text-zinc-400 hover:border-zinc-800 hover:bg-zinc-900 hover:text-zinc-50 focus-visible:outline-zinc-300",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-[13px]",
};

const BASE_CLASSES =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-none font-mono font-semibold tracking-tight transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-pending:cursor-wait data-pending:opacity-75";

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
