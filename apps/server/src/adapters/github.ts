const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_ACCEPT_HEADER = "application/vnd.github+json";
const GITHUB_USER_AGENT = "Juryrigg";

const PROTECTED_BRANCH_NAMES = new Set(["main", "master"]);

export type GitHubAdapterErrorCode =
  | "GITHUB_TOKEN_MISSING"
  | "PROTECTED_BRANCH"
  | "INVALID_INPUT"
  | "GITHUB_API_ERROR"
  | "GITHUB_NETWORK_ERROR"
  | "GITHUB_RESPONSE_INVALID";

export class GitHubAdapterError extends Error {
  readonly code: GitHubAdapterErrorCode;
  readonly status?: number;

  constructor(
    code: GitHubAdapterErrorCode,
    message: string,
    options?: ErrorOptions & { status?: number },
  ) {
    super(message, options);
    this.name = "GitHubAdapterError";
    this.code = code;
    this.status = options?.status;
  }
}

export interface CreatePullRequestInput {
  owner: string;
  repo: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body: string;
}

export interface CreatePullRequestResult {
  number: number;
  htmlUrl: string;
  url: string;
  state: string;
  headRef: string;
  baseRef: string;
}

export interface CommentOnPullRequestInput {
  owner: string;
  repo: string;
  prNumber: number;
  body: string;
}

export interface CommentOnPullRequestResult {
  id: number;
  htmlUrl: string;
  url: string;
}

export interface GitHubPullRequestPort {
  createPullRequest(input: CreatePullRequestInput): Promise<CreatePullRequestResult>;
  commentOnPullRequest(input: CommentOnPullRequestInput): Promise<CommentOnPullRequestResult>;
}

export interface GitHubAdapterOptions {
  token: string | null | undefined;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

function normalizeBranchName(branch: string): string {
  return branch.trim().replace(/^refs\/heads\//, "");
}

function sanitizeMessage(message: string, secretToken: string): string {
  if (!secretToken) {
    return message;
  }
  return message.split(secretToken).join("[REDACTED]");
}

function assertValidRepoTarget(owner: string, repo: string): { owner: string; repo: string } {
  const trimmedOwner = owner.trim();
  const trimmedRepo = repo.trim();
  if (!trimmedOwner || !trimmedRepo) {
    throw new GitHubAdapterError("INVALID_INPUT", "GitHub owner and repo must be non-empty.");
  }
  return { owner: trimmedOwner, repo: trimmedRepo };
}

function assertNonDefaultHeadBranch(
  headBranch: string,
  baseBranch: string,
): {
  headBranch: string;
  baseBranch: string;
} {
  const normalizedHead = normalizeBranchName(headBranch);
  const normalizedBase = normalizeBranchName(baseBranch);

  if (!normalizedHead || !normalizedBase) {
    throw new GitHubAdapterError(
      "INVALID_INPUT",
      "GitHub pull request headBranch and baseBranch must be non-empty.",
    );
  }

  if (PROTECTED_BRANCH_NAMES.has(normalizedHead) || normalizedHead === normalizedBase) {
    throw new GitHubAdapterError(
      "PROTECTED_BRANCH",
      `Refusing to open pull request from protected or base branch "${normalizedHead}".`,
    );
  }

  return { headBranch: normalizedHead, baseBranch: normalizedBase };
}

async function parseErrorDetail(response: Response, secretToken: string): Promise<string> {
  try {
    const text = await response.text();
    if (!text) {
      return response.statusText || `HTTP ${response.status}`;
    }
    try {
      const parsed = JSON.parse(text) as { message?: unknown };
      if (typeof parsed.message === "string" && parsed.message.trim().length > 0) {
        return sanitizeMessage(parsed.message.trim(), secretToken);
      }
    } catch {
      // Fall through to plain text summary
    }
    return sanitizeMessage(text.slice(0, 200), secretToken);
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

/**
 * Web `fetch`-based GitHub REST API client for opening pull requests and posting PR comments.
 * Enforces a non-default head branch guard (ADR-006) and never logs tokens.
 */
export function createGitHubAdapter(options: GitHubAdapterOptions): GitHubPullRequestPort {
  const token = options.token?.trim() ?? "";
  const apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_GITHUB_API_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  async function requestJson<T>(path: string, payload: Record<string, unknown>): Promise<T> {
    if (!token) {
      throw new GitHubAdapterError(
        "GITHUB_TOKEN_MISSING",
        "GitHub token (GITHUB_TOKEN) is not configured.",
      );
    }

    let response: Response;
    try {
      response = await fetchImpl(`${apiBaseUrl}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: GITHUB_ACCEPT_HEADER,
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
          "User-Agent": GITHUB_USER_AGENT,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      const detail =
        error instanceof Error && error.message ? `: ${sanitizeMessage(error.message, token)}` : "";
      throw new GitHubAdapterError("GITHUB_NETWORK_ERROR", `GitHub API request failed${detail}`);
    }

    if (!response.ok) {
      const detail = await parseErrorDetail(response, token);
      throw new GitHubAdapterError(
        "GITHUB_API_ERROR",
        `GitHub API returned ${response.status}: ${detail}`,
        { status: response.status },
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new GitHubAdapterError(
        "GITHUB_RESPONSE_INVALID",
        "GitHub API returned a non-JSON response body.",
        { status: response.status },
      );
    }
  }

  return {
    async createPullRequest(input: CreatePullRequestInput): Promise<CreatePullRequestResult> {
      const { owner, repo } = assertValidRepoTarget(input.owner, input.repo);
      const { headBranch, baseBranch } = assertNonDefaultHeadBranch(
        input.headBranch,
        input.baseBranch,
      );

      if (!input.title.trim()) {
        throw new GitHubAdapterError("INVALID_INPUT", "Pull request title must be non-empty.");
      }

      const data = await requestJson<{
        number?: unknown;
        html_url?: unknown;
        url?: unknown;
        state?: unknown;
        head?: { ref?: unknown };
        base?: { ref?: unknown };
      }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`, {
        title: input.title,
        body: input.body,
        head: headBranch,
        base: baseBranch,
      });

      if (
        typeof data.number !== "number" ||
        typeof data.html_url !== "string" ||
        typeof data.url !== "string"
      ) {
        throw new GitHubAdapterError(
          "GITHUB_RESPONSE_INVALID",
          "GitHub pull request response is missing required fields.",
        );
      }

      return {
        number: data.number,
        htmlUrl: data.html_url,
        url: data.url,
        state: typeof data.state === "string" ? data.state : "open",
        headRef: typeof data.head?.ref === "string" ? data.head.ref : headBranch,
        baseRef: typeof data.base?.ref === "string" ? data.base.ref : baseBranch,
      };
    },

    async commentOnPullRequest(
      input: CommentOnPullRequestInput,
    ): Promise<CommentOnPullRequestResult> {
      const { owner, repo } = assertValidRepoTarget(input.owner, input.repo);

      if (!Number.isInteger(input.prNumber) || input.prNumber <= 0) {
        throw new GitHubAdapterError(
          "INVALID_INPUT",
          "Pull request number must be a positive integer.",
        );
      }

      if (!input.body.trim()) {
        throw new GitHubAdapterError(
          "INVALID_INPUT",
          "Pull request comment body must be non-empty.",
        );
      }

      const data = await requestJson<{
        id?: unknown;
        html_url?: unknown;
        url?: unknown;
      }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${input.prNumber}/comments`,
        { body: input.body },
      );

      if (
        typeof data.id !== "number" ||
        typeof data.html_url !== "string" ||
        typeof data.url !== "string"
      ) {
        throw new GitHubAdapterError(
          "GITHUB_RESPONSE_INVALID",
          "GitHub comment response is missing required fields.",
        );
      }

      return {
        id: data.id,
        htmlUrl: data.html_url,
        url: data.url,
      };
    },
  };
}
