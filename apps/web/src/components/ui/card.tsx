import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

export interface CardProps {
  title?: string;
  description?: string;
  actions?: JSX.Element;
  class?: string;
  children?: JSX.Element;
}

export function Card(props: CardProps): JSX.Element {
  return (
    <section
      class={`overflow-hidden rounded-none border border-zinc-800 bg-[#111113] font-mono ${props.class ?? ""}`}
    >
      <Show when={props.title || props.description || props.actions}>
        <CardHeader>
          <div class="space-y-1">
            <Show when={props.title}>{(title) => <CardTitle>{title()}</CardTitle>}</Show>
            <Show when={props.description}>
              {(description) => <CardDescription>{description()}</CardDescription>}
            </Show>
          </div>
          <Show when={props.actions}>
            {(actions) => <div class="flex shrink-0 items-center gap-2">{actions()}</div>}
          </Show>
        </CardHeader>
      </Show>
      <Show when={props.children}>{(children) => <CardContent>{children()}</CardContent>}</Show>
    </section>
  );
}

export interface CardSectionProps {
  class?: string;
  children?: JSX.Element;
}

export function CardHeader(props: CardSectionProps): JSX.Element {
  return (
    <div
      class={`flex flex-col gap-3 border-b border-zinc-800 bg-zinc-950/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${props.class ?? ""}`}
    >
      {props.children}
    </div>
  );
}

export function CardTitle(props: CardSectionProps): JSX.Element {
  return (
    <h2
      class={`font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-100 ${props.class ?? ""}`}
    >
      {props.children}
    </h2>
  );
}

export function CardDescription(props: CardSectionProps): JSX.Element {
  return (
    <p class={`font-mono text-xs leading-relaxed text-zinc-400 ${props.class ?? ""}`}>
      {props.children}
    </p>
  );
}

export function CardContent(props: CardSectionProps): JSX.Element {
  return <div class={`px-5 py-4 ${props.class ?? ""}`}>{props.children}</div>;
}

export function CardFooter(props: CardSectionProps): JSX.Element {
  return (
    <div
      class={`flex items-center justify-end gap-3 border-t border-zinc-800 bg-zinc-950/60 px-5 py-3 ${props.class ?? ""}`}
    >
      {props.children}
    </div>
  );
}
