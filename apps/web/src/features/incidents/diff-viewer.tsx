import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

export type DiffLineType = "header" | "hunk" | "add" | "remove" | "context";

export interface ParsedDiffLine {
  type: DiffLineType;
  prefix: string;
  content: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
}

export interface DiffViewerProps {
  diff: string | null | undefined;
  title?: string;
  class?: string;
}

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseUnifiedDiff(diff: string): ParsedDiffLine[] {
  const normalized = diff.replace(/\r\n/g, "\n");
  if (normalized.trim().length === 0) {
    return [];
  }

  const rawLines = normalized.split("\n");
  // Drop a single trailing empty element produced by a trailing newline
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const parsed: ParsedDiffLine[] = [];
  let oldLine: number | null = null;
  let newLine: number | null = null;

  for (const raw of rawLines) {
    if (
      raw.startsWith("diff --git ") ||
      raw.startsWith("index ") ||
      raw.startsWith("--- ") ||
      raw.startsWith("+++ ") ||
      raw.startsWith("new file mode ") ||
      raw.startsWith("deleted file mode ")
    ) {
      parsed.push({
        type: "header",
        prefix: "",
        content: raw,
        oldLineNumber: null,
        newLineNumber: null,
      });
      continue;
    }

    const hunkMatch = HUNK_HEADER_REGEX.exec(raw);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      parsed.push({
        type: "hunk",
        prefix: "",
        content: raw,
        oldLineNumber: null,
        newLineNumber: null,
      });
      continue;
    }

    if (raw.startsWith("+")) {
      const currentNew = newLine;
      if (newLine !== null) {
        newLine += 1;
      }
      parsed.push({
        type: "add",
        prefix: "+",
        content: raw.slice(1),
        oldLineNumber: null,
        newLineNumber: currentNew,
      });
      continue;
    }

    if (raw.startsWith("-")) {
      const currentOld = oldLine;
      if (oldLine !== null) {
        oldLine += 1;
      }
      parsed.push({
        type: "remove",
        prefix: "-",
        content: raw.slice(1),
        oldLineNumber: currentOld,
        newLineNumber: null,
      });
      continue;
    }

    if (raw.startsWith("\\ ")) {
      parsed.push({
        type: "header",
        prefix: "",
        content: raw,
        oldLineNumber: null,
        newLineNumber: null,
      });
      continue;
    }

    const currentOld = oldLine;
    const currentNew = newLine;
    if (oldLine !== null) {
      oldLine += 1;
    }
    if (newLine !== null) {
      newLine += 1;
    }

    parsed.push({
      type: "context",
      prefix: raw.startsWith(" ") ? " " : "",
      content: raw.startsWith(" ") ? raw.slice(1) : raw,
      oldLineNumber: currentOld,
      newLineNumber: currentNew,
    });
  }

  return parsed;
}

const LINE_ROW_CLASS: Record<DiffLineType, string> = {
  header: "bg-neutral-900/90 text-neutral-300 font-semibold border-y border-neutral-800/80",
  hunk: "bg-indigo-500/10 text-indigo-300 border-y border-indigo-500/20",
  add: "bg-emerald-500/10 text-emerald-200",
  remove: "bg-rose-500/10 text-rose-200",
  context: "text-neutral-300",
};

const LINE_PREFIX_CLASS: Record<DiffLineType, string> = {
  header: "text-neutral-500",
  hunk: "text-indigo-400",
  add: "text-emerald-400",
  remove: "text-rose-400",
  context: "text-neutral-600",
};

export function DiffViewer(props: DiffViewerProps): JSX.Element {
  const lines = createMemo(() => parseUnifiedDiff(props.diff ?? ""));
  const stats = createMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const line of lines()) {
      if (line.type === "add") additions += 1;
      else if (line.type === "remove") deletions += 1;
    }
    return { additions, deletions };
  });

  return (
    <div
      class={`overflow-hidden rounded-xl border border-neutral-800/90 bg-neutral-950 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)] ${props.class ?? ""}`}
    >
      <div class="flex items-center justify-between gap-3 border-b border-neutral-800/80 bg-neutral-900/70 px-4 py-2.5">
        <span class="font-mono text-xs font-medium text-neutral-200">
          {props.title ?? "Unified Diff"}
        </span>
        <Show when={lines().length > 0}>
          <div class="flex items-center gap-2 font-mono text-xs tabular-nums">
            <span class="text-emerald-400">+{stats().additions}</span>
            <span class="text-rose-400">-{stats().deletions}</span>
          </div>
        </Show>
      </div>

      <Show
        when={lines().length > 0}
        fallback={
          <p class="px-4 py-6 text-center text-sm text-neutral-500">No unified diff available.</p>
        }
      >
        <div class="overflow-x-auto">
          <table class="w-full border-collapse font-mono text-xs leading-5">
            <tbody>
              <For each={lines()}>
                {(line) => (
                  <tr data-line-type={line.type} class={LINE_ROW_CLASS[line.type]}>
                    <td
                      aria-hidden="true"
                      class="w-10 select-none border-r border-neutral-800/70 px-2 py-0.5 text-right tabular-nums text-neutral-600"
                    >
                      {line.oldLineNumber ?? ""}
                    </td>
                    <td
                      aria-hidden="true"
                      class="w-10 select-none border-r border-neutral-800/70 px-2 py-0.5 text-right tabular-nums text-neutral-600"
                    >
                      {line.newLineNumber ?? ""}
                    </td>
                    <td
                      aria-hidden="true"
                      class={`w-5 select-none px-1.5 py-0.5 text-center font-semibold ${LINE_PREFIX_CLASS[line.type]}`}
                    >
                      {line.prefix}
                    </td>
                    <td class="whitespace-pre px-2 py-0.5">{line.content}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </div>
  );
}
