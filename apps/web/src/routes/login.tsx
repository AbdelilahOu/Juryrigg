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
      <main class="relative isolate flex flex-1 items-center justify-center overflow-hidden bg-neutral-950 px-4 py-12 sm:px-6">
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 top-0 -z-10 mx-auto h-64 max-w-xl rounded-full bg-indigo-500/10 blur-3xl"
        />

        <div class="w-full max-w-md space-y-6">
          <div class="space-y-2 text-center">
            <div class="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 font-mono text-sm font-bold text-indigo-300 ring-1 ring-inset ring-indigo-500/40">
              JR
            </div>
            <h1 class="text-2xl font-semibold tracking-tight text-neutral-100">
              {mode() === "sign-in" ? "Sign in to Juryrigg" : "Create your console account"}
            </h1>
            <p class="text-sm text-neutral-400">
              {mode() === "sign-in"
                ? "Access your incidents, connected projects, and approval policies."
                : "Set up an operator account to monitor Workers and review AI-drafted fixes."}
            </p>
          </div>

          <Card class="bg-neutral-900/60 backdrop-blur-sm">
            <Tabs
              value={mode()}
              onValueChange={(next) => {
                if (next === "sign-in" || next === "sign-up") {
                  setMode(next);
                }
              }}
              class="space-y-5"
            >
              <TabsList aria-label="Authentication mode" class="grid w-full grid-cols-2 pb-0">
                <TabsTab value="sign-in" class="justify-center py-2 text-xs font-medium">
                  Sign In
                </TabsTab>
                <TabsTab value="sign-up" class="justify-center py-2 text-xs font-medium">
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

          <p class="text-center font-mono text-[11px] text-neutral-500">
            Zero autonomous merges · Explicit human approval required
          </p>
        </div>
      </main>
    </>
  );
}
