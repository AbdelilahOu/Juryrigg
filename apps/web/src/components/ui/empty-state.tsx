import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: JSX.Element;
  class?: string;
}

export function EmptyState(props: EmptyStateProps): JSX.Element {
  return (
    <div
      role="status"
      class={`flex flex-col items-center justify-center rounded-none border border-dashed border-zinc-800 bg-zinc-950 px-6 py-12 text-center font-mono ${props.class ?? ""}`}
    >
      <div
        aria-hidden="true"
        class="mb-3.5 flex h-9 w-9 items-center justify-center rounded-none border border-zinc-800 bg-[#111113] text-zinc-400"
      >
        <span class="h-2 w-2 rounded-none bg-zinc-400" />
      </div>
      <h3 class="text-sm font-semibold tracking-tight text-zinc-50">{props.title}</h3>
      <Show when={props.description}>
        {(description) => (
          <p class="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">{description()}</p>
        )}
      </Show>
      <Show when={props.action}>{(action) => <div class="mt-5">{action()}</div>}</Show>
    </div>
  );
}
