export interface ServiceFetcher {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface ServerTarget {
  apiBinding?: ServiceFetcher;
  serverUrl?: string;
}

interface CloudflareWorkersEnv {
  API?: ServiceFetcher;
}

const CLOUDFLARE_WORKERS_SPECIFIER = "cloudflare:workers";

/**
 * Resolves the Cloudflare Service Binding (`env.API`) when running inside a
 * Cloudflare Worker (production or `alchemy dev`). Returns `undefined` in
 * browser contexts, unit tests, and bare `vp dev`.
 */
export async function getApiServiceBinding(): Promise<ServiceFetcher | undefined> {
  if (typeof window !== "undefined") {
    return undefined;
  }

  try {
    const mod = (await import(/* @vite-ignore */ CLOUDFLARE_WORKERS_SPECIFIER)) as {
      env?: CloudflareWorkersEnv;
    };
    const binding = mod?.env?.API;
    if (binding && typeof binding.fetch === "function") {
      return binding;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function resolveServerTarget(target: string | ServerTarget | undefined): ServerTarget {
  if (typeof target === "string") {
    return { serverUrl: target || undefined };
  }
  return {
    apiBinding: target?.apiBinding,
    serverUrl: target?.serverUrl || undefined,
  };
}
