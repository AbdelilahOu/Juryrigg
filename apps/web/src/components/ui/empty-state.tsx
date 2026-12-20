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
      class={`flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800 bg-neutral-950/60 px-6 py-12 text-center ${props.class ?? ""}`}
    >
      <div
        aria-hidden="true"
        class="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-neutral-800 bg-neutral-900 text-neutral-400"
      >
        <span class="h-2.5 w-2.5 rounded-full bg-neutral-600" />
      </div>
      <h3 class="text-sm font-semibold text-neutral-100">{props.title}</h3>
      <Show when={props.description}>
        {(description) => <p class="mt-1.5 max-w-md text-sm text-neutral-400">{description()}</p>}
      </Show>
      <Show when={props.action}>{(action) => <div class="mt-4">{action()}</div>}</Show>
    </div>
  );
}
