import { useNavigate } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { createSignal, onSettled, Show } from "solid-js";
import z from "zod";

import { Button, Field, FieldDescription, FieldLabel, Input } from "~/components/ui";
import { authClient } from "~/lib/auth-client";

const signUpSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters"),
  email: z.email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export interface SignUpFormProps {
  onSwitchToSignIn: () => void;
}

export default function SignUpForm(props: SignUpFormProps): JSX.Element {
  const navigate = useNavigate();
  const [error, setError] = createSignal<string>();
  const [isSubmitting, setIsSubmitting] = createSignal(false);
  const [hydrated, setHydrated] = createSignal(false);
  onSettled(() => {
    setHydrated(true);
  });

  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const result = signUpSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }

    setIsSubmitting(true);
    setError();
    try {
      await authClient.signUp.email(result.data, {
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
        <Field name="name">
          <FieldLabel>Name</FieldLabel>
          <Input id="sign-up-name" name="name" placeholder="Ada Lovelace" required />
        </Field>

        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <Input
            id="sign-up-email"
            name="email"
            type="email"
            placeholder="operator@example.test"
            required
          />
        </Field>

        <Field name="password">
          <FieldLabel>Password</FieldLabel>
          <Input
            id="sign-up-password"
            name="password"
            type="password"
            placeholder="At least 8 characters"
            required
          />
          <FieldDescription>Minimum 8 characters.</FieldDescription>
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
          {isSubmitting() ? "Creating account..." : "Create Account"}
        </Button>
      </form>

      <div class="border-t border-neutral-800/80 pt-4 text-center">
        <button
          type="button"
          onClick={() => props.onSwitchToSignIn()}
          class="text-xs text-neutral-400 transition-colors hover:text-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
        >
          Already have an account? <span class="font-medium text-indigo-300">Sign In</span>
        </button>
      </div>
    </div>
  );
}
