import { createClient, type AuthClient } from "@Juryrigg/auth/client";

import { ENV } from "./env.public";

const authBaseUrl = typeof window !== "undefined" ? window.location.origin : ENV.VITE_SERVER_URL;

export const authClient: AuthClient = createClient(authBaseUrl);
