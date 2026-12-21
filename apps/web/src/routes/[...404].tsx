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
      <main class="flex flex-1 items-center justify-center bg-neutral-950 px-4 py-16 sm:px-6">
        <Card class="w-full max-w-md bg-neutral-900/60">
          <div class="space-y-5 py-2 text-center">
            <span class="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-950 px-3 py-1 font-mono text-xs text-neutral-400">
              <span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-rose-400" />
              404 · Route Not Found
            </span>

            <div class="space-y-2">
              <h1 class="text-2xl font-semibold tracking-tight text-neutral-100">Page not found</h1>
              <p class="text-sm text-neutral-400">
                The console route you requested does not exist or has moved.
              </p>
            </div>

            <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Button href="/dashboard" variant="primary" size="md">
                Back to Console
              </Button>
              <Button href="/" variant="secondary" size="md">
                Return Home
              </Button>
            </div>
          </div>
        </Card>
      </main>
    </>
  );
}
