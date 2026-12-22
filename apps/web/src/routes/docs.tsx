import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";

import { DocsPage } from "~/features/docs";

export default function DocsRoute(): JSX.Element {
  return (
    <>
      <Title>Docs &amp; Self-Hosting · Juryrigg</Title>
      <DocsPage />
    </>
  );
}
