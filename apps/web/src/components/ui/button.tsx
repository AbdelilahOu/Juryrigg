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
    "bg-indigo-600 text-white hover:bg-indigo-500 focus-visible:outline-indigo-400 border border-transparent",
  secondary:
    "border border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800 focus-visible:outline-indigo-400",
  danger:
    "border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 focus-visible:outline-rose-400",
  violet:
    "border border-violet-500/35 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 focus-visible:outline-violet-400",
  ghost:
    "border border-transparent bg-transparent text-neutral-400 hover:bg-neutral-900 hover:text-neutral-100 focus-visible:outline-indigo-400",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-xs",
  md: "px-4 py-2 text-sm",
};

const BASE_CLASSES =
  "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-pending:cursor-wait data-pending:opacity-75";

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
