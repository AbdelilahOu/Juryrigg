import { useNavigate } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { createSignal, onSettled, Show } from "solid-js";
import z from "zod";

import { Button, Field, FieldLabel, Input } from "~/components/ui";
import { authClient } from "~/lib/auth-client";

const signInSchema = z.object({
  email: z.email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export interface SignInFormProps {
  onSwitchToSignUp: () => void;
}

export default function SignInForm(props: SignInFormProps): JSX.Element {
  const navigate = useNavigate();
  const [error, setError] = createSignal<string>();
  const [isSubmitting, setIsSubmitting] = createSignal(false);
  const [hydrated, setHydrated] = createSignal(false);
  onSettled(() => {
    setHydrated(true);
  });

  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const result = signInSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }

    setIsSubmitting(true);
    setError();
    try {
      await authClient.signIn.email(result.data, {
        onSuccess: async () => {
          await authClient.useSession.get().refetch();
          const session = authClient.useSession.get();
          if (!session.data) {
            setError(
              session.error?.message || "Unable to load your session. Please sign in again.",
            );
            return;
          }
          navigate("/dashboard");
        },
        onError: ({ error }) => {
          setError(error.message);
        },
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div class="space-y-5">
      <form method="post" onSubmit={submit} class="space-y-4">
        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <Input
            id="sign-in-email"
            name="email"
            type="email"
            placeholder="operator@example.test"
            required
          />
        </Field>

        <Field name="password">
          <FieldLabel>Password</FieldLabel>
          <Input
            id="sign-in-password"
            name="password"
            type="password"
            placeholder="••••••••"
            required
          />
        </Field>

        <Show when={error()}>
          {(message) => (
            <p
              role="alert"
              class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {message()}
            </p>
          )}
        </Show>

        <Button
          type="submit"
          variant="primary"
          size="md"
          class="w-full"
          disabled={!hydrated() || isSubmitting()}
        >
          {isSubmitting() ? "Signing in..." : "Sign In"}
        </Button>
      </form>

      <div class="border-t border-neutral-800/80 pt-4 text-center">
        <button
          type="button"
          onClick={() => props.onSwitchToSignUp()}
          class="text-xs text-neutral-400 transition-colors hover:text-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
        >
          Need an account? <span class="font-medium text-indigo-300">Create Account</span>
        </button>
      </div>
    </div>
  );
}
