import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import SignInForm from "~/components/sign-in-form";
import SignUpForm from "~/components/sign-up-form";
import { Card, Tabs, TabsList, TabsPanel, TabsTab } from "~/components/ui";

type AuthMode = "sign-in" | "sign-up";

export default function Login(): JSX.Element {
  const [mode, setMode] = createSignal<AuthMode>("sign-in");

  return (
    <>
      <Title>{mode() === "sign-in" ? "Sign In · Juryrigg" : "Create Account · Juryrigg"}</Title>
      <main class="flex flex-1 items-center justify-center bg-[#09090b] px-4 py-12 sm:px-6">
        <div class="w-full max-w-md space-y-6">
          <div class="space-y-2 text-center">
            <div class="mx-auto flex h-10 w-10 items-center justify-center rounded-none bg-zinc-50 text-sm font-bold text-zinc-950">
              JR
            </div>
            <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
              JURYRIGG // OPERATOR ACCESS
            </p>
            <h1 class="text-2xl font-bold tracking-tight text-[#fafafa]">
              {mode() === "sign-in" ? "Sign in to Juryrigg" : "Create your console account"}
            </h1>
            <p class="text-xs text-[#a1a1aa]">
              {mode() === "sign-in"
                ? "Access your incidents, connected projects, and approval policies."
                : "Set up an operator account to monitor Workers and review AI-drafted fixes."}
            </p>
          </div>

          <Card class="rounded-none border-[#27272a] bg-[#111113] shadow-none">
            <Tabs
              value={mode()}
              onValueChange={(next) => {
                if (next === "sign-in" || next === "sign-up") {
                  setMode(next);
                }
              }}
              class="space-y-5"
            >
              <TabsList
                aria-label="Authentication mode"
                class="grid w-full grid-cols-2 rounded-none border-[#27272a] bg-[#09090b] p-1 shadow-none"
              >
                <TabsTab
                  value="sign-in"
                  class="justify-center rounded-none py-2 text-xs font-medium text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-zinc-100 data-selected:border-zinc-50 data-selected:bg-zinc-50 data-selected:font-bold data-selected:text-zinc-950 data-selected:shadow-none"
                >
                  Sign In
                </TabsTab>
                <TabsTab
                  value="sign-up"
                  class="justify-center rounded-none py-2 text-xs font-medium text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-zinc-100 data-selected:border-zinc-50 data-selected:bg-zinc-50 data-selected:font-bold data-selected:text-zinc-950 data-selected:shadow-none"
                >
                  Create Account
                </TabsTab>
              </TabsList>

              <TabsPanel value="sign-in">
                <SignInForm onSwitchToSignUp={() => setMode("sign-up")} />
              </TabsPanel>

              <TabsPanel value="sign-up">
                <SignUpForm onSwitchToSignIn={() => setMode("sign-in")} />
              </TabsPanel>
            </Tabs>
          </Card>

          <p class="text-center text-[11px] uppercase tracking-[0.06em] text-[#71717a]">
            Zero autonomous merges · Explicit human approval required
          </p>
        </div>
      </main>
    </>
  );
}
