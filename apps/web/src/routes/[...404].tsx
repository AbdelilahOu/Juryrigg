import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { httpStatus, type JSX } from "@solidjs/web";

import { Button, Card } from "~/components/ui";

export const route = {
  preload: () => httpStatus(404),
} satisfies RouteDefinition;

export default function NotFound(): JSX.Element {
  return (
    <>
      <Title>Not Found · Juryrigg</Title>
      <main class="flex flex-1 items-center justify-center bg-[#09090b] px-4 py-16 sm:px-6">
        <Card class="w-full max-w-md rounded-none border-[#27272a] bg-[#111113] shadow-none">
          <div class="space-y-5 py-2 text-center">
            <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
              JURYRIGG // ROUTE ERROR
            </p>

            <span class="inline-flex items-center gap-2 rounded-none border border-[#27272a] bg-[#09090b] px-3 py-1 text-xs text-[#a1a1aa]">
              <span aria-hidden="true" class="h-1.5 w-1.5 rounded-none bg-rose-400" />
              404 · Route Not Found
            </span>

            <div class="space-y-2">
              <h1 class="text-2xl font-bold tracking-tight text-[#fafafa]">Page not found</h1>
              <p class="text-xs text-[#a1a1aa]">
                The console route you requested does not exist or has moved.
              </p>
            </div>

            <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Button
                href="/dashboard"
                variant="primary"
                size="md"
                class="rounded-none border-zinc-50 bg-zinc-50 font-bold text-zinc-950 shadow-none hover:bg-zinc-200 focus-visible:outline-zinc-100"
              >
                Back to Console
              </Button>
              <Button
                href="/"
                variant="secondary"
                size="md"
                class="rounded-none border-[#27272a] bg-[#18181b] text-[#fafafa] shadow-none hover:border-[#3f3f46] hover:bg-[#27272a] focus-visible:outline-zinc-100"
              >
                Return Home
              </Button>
            </div>
          </div>
        </Card>
      </main>
    </>
  );
}
