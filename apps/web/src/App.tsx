import { Title } from "@solidjs/meta";
import { QueryClientProvider } from "@tanstack/solid-query";
import { Loading, Show } from "solid-js";

import Header from "~/components/header";
import Loader from "~/components/loader";
import { Router } from "~/router";
import { createQueryClient } from "~/utils/orpc";

import "./styles.css";

export function isDashboardPathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/dashboard" || normalized.startsWith("/dashboard/");
}

export default function App() {
  const queryClient = createQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        {(props) => {
          const isDashboard = () => isDashboardPathname(props.location.pathname);

          return (
            <>
              <Title>Juryrigg</Title>
              <div
                class={
                  isDashboard()
                    ? "min-h-svh bg-[#09090b] text-[#f4f4f5]"
                    : "grid min-h-svh grid-rows-[auto_1fr] bg-[#09090b] text-[#f4f4f5]"
                }
              >
                <Show when={!isDashboard()}>
                  <Header />
                </Show>
                <Loading fallback={<Loader />}>{props.children}</Loading>
              </div>
            </>
          );
        }}
      </Router>
    </QueryClientProvider>
  );
}
