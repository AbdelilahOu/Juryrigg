import type { JSX } from "@solidjs/web";
import { createSignal, onCleanup } from "solid-js";

import { Button } from "~/components/ui";

export interface CodeBlockProps {
  title: string;
  language?: string;
  code: string;
}

export function CodeBlock(props: CodeBlockProps): JSX.Element {
  const [copied, setCopied] = createSignal(false);

  let timeout: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(props.code);
      setCopied(true);
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
      timeout = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted environments
    }
  };

  return (
    <div class="overflow-hidden rounded-none border border-[#27272a] bg-[#0c0c0f]">
      <div class="flex items-center justify-between gap-2 border-b border-[#27272a] bg-[#111113] px-3.5 py-2">
        <div class="flex items-center gap-2 text-[11px]">
          <span class="font-semibold text-zinc-200">{props.title}</span>
          {props.language ? (
            <span class="rounded-none border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.06em] text-zinc-500">
              {props.language}
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          variant={copied() ? "primary" : "secondary"}
          size="sm"
          aria-label={`Copy ${props.title}`}
          onClick={handleCopy}
        >
          {copied() ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre class="overflow-x-auto p-4 text-xs leading-relaxed text-zinc-200">
        <code>{props.code}</code>
      </pre>
    </div>
  );
}
