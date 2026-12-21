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
      class={`flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800/90 bg-neutral-950/50 px-6 py-12 text-center ${props.class ?? ""}`}
    >
      <div
        aria-hidden="true"
        class="mb-3.5 flex h-10 w-10 items-center justify-center rounded-xl border border-neutral-800/90 bg-neutral-900/90 text-neutral-400 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]"
      >
        <span class="h-2 w-2 rounded-full bg-indigo-400/70 ring-4 ring-indigo-500/10" />
      </div>
      <h3 class="text-sm font-semibold tracking-tight text-neutral-100">{props.title}</h3>
      <Show when={props.description}>
        {(description) => (
          <p class="mt-1.5 max-w-md text-xs leading-relaxed text-neutral-400">{description()}</p>
        )}
      </Show>
      <Show when={props.action}>{(action) => <div class="mt-5">{action()}</div>}</Show>
    </div>
  );
}
