import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";

import { LandingPage } from "~/features/landing";
import { useSession } from "~/lib/auth-client";
import { orpc } from "~/utils/orpc";

export default function Home(): JSX.Element {
  const session = useSession();
  const healthCheck = useQuery(() => ({
    ...orpc.healthCheck.queryOptions(),
    deferStream: true,
    retry: false,
  }));

  const isConnected = () =>
    !healthCheck.isPending && !healthCheck.isError && healthCheck.data === "OK";
  const isSignedIn = () => !session().isPending && Boolean(session().data);

  return (
    <>
      <Title>Juryrigg · Autonomous Edge Auto-Fix</Title>
      <LandingPage
        isSignedIn={isSignedIn()}
        isHealthPending={healthCheck.isPending}
        isConnected={isConnected()}
      />
    </>
  );
}
