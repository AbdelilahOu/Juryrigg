import type {
  GitHubRepositoriesPort,
  GitHubRepositorySummary,
  ListGitHubRepositoriesOptions,
} from "@Juryrigg/api/modules/service-mappings/service-mappings.ports";

const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_ACCEPT_HEADER = "application/vnd.github+json";
const GITHUB_USER_AGENT = "Juryrigg";

const PROTECTED_BRANCH_NAMES = new Set(["main", "master"]);
const FAILED_CHECK_CONCLUSIONS = new Set(["failure", "timed_out"]);
const MAX_CHECK_LOG_EXCERPT_CHARS = 8_000;
const ERROR_WINDOW_CONTEXT_BEFORE = 30;
const ERROR_WINDOW_CONTEXT_AFTER = 15;
const ERROR_CLUSTER_MAX_LOOKBACK = 60;

// Matches ANSI CSI and OSC escape sequences without literal control characters in regex literals.
const ANSI_ESCAPE_REGEX = new RegExp(
  `${String.fromCharCode(0x1b)}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${String.fromCharCode(0x07)}${String.fromCharCode(0x1b)}]*(?:${String.fromCharCode(0x07)}|${String.fromCharCode(0x1b)}\\\\))`,
  "g",
);
const LEADING_ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s?/;
const ERROR_MARKER_REGEX =
  /##\[error\]|SyntaxError|TypeError|ReferenceError|Error:|error TS|Process completed with exit code/;
const POST_CLEANUP_MARKER_REGEX =
  /^(?:##\[group\])?(?:Post job cleanup\.|Post (?:Run |Checkout\b|Set up |Setup )|Cleaning up orphan processes)/i;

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

export interface FetchFailedCheckLogsInput {
  owner: string;
  repo: string;
  commitSha: string;
}

export interface GetPullRequestHeadBranchInput {
  owner: string;
  repo: string;
  prNumber: number;
}

export interface GitHubCheckLogsPort {
  fetchFailedCheckLogs(input: FetchFailedCheckLogsInput): Promise<string | null>;
}

export interface GitHubPullRequestMetadataPort {
  getPullRequestHeadBranch(input: GetPullRequestHeadBranchInput): Promise<string | null>;
}

export interface GitHubPullRequestPort {
  createPullRequest(input: CreatePullRequestInput): Promise<CreatePullRequestResult>;
  commentOnPullRequest(input: CommentOnPullRequestInput): Promise<CommentOnPullRequestResult>;
}

export type GitHubAdapter = GitHubPullRequestPort &
  GitHubCheckLogsPort &
  GitHubPullRequestMetadataPort &
  GitHubRepositoriesPort;

export interface GitHubAdapterOptions {
  token: string | null | undefined;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Strips ANSI escape sequences and leading GitHub Actions ISO-8601 timestamps
 * from raw job log text.
 */
export function cleanGitHubActionsLog(rawLog: string): string {
  return rawLog
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(ANSI_ESCAPE_REGEX, "")
    .split("\n")
    .map((line) => line.replace(LEADING_ISO_TIMESTAMP_REGEX, ""))
    .join("\n");
}

function capExcerptToLimit(text: string, maxChars = MAX_CHECK_LOG_EXCERPT_CHARS): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return trimmed.slice(trimmed.length - maxChars).trimStart();
}

/**
 * Extracts the relevant error window from a cleaned GitHub Actions job log.
 * Avoids slicing the raw tail (which usually contains Post Checkout / orphan
 * process cleanup boilerplate). Falls back to the last non-cleanup lines if no
 * known error marker is present.
 */
export function extractFailedCheckLogExcerpt(
  rawLog: string,
  maxChars = MAX_CHECK_LOG_EXCERPT_CHARS,
): string | null {
  const cleaned = cleanGitHubActionsLog(rawLog);
  if (!cleaned.trim()) {
    return null;
  }

  const lines = cleaned.split("\n");
  const cleanupStartIdx = lines.findIndex((line) => POST_CLEANUP_MARKER_REGEX.test(line.trim()));
  const effectiveLines = cleanupStartIdx > 0 ? lines.slice(0, cleanupStartIdx) : lines;

  const markerIndices: number[] = [];
  for (let i = 0; i < effectiveLines.length; i += 1) {
    if (ERROR_MARKER_REGEX.test(effectiveLines[i] ?? "")) {
      markerIndices.push(i);
    }
  }

  if (markerIndices.length > 0) {
    const lastMarkerIdx = markerIndices[markerIndices.length - 1]!;
    let clusterStartIdx = lastMarkerIdx;
    for (let i = markerIndices.length - 2; i >= 0; i -= 1) {
      const idx = markerIndices[i]!;
      if (lastMarkerIdx - idx <= ERROR_CLUSTER_MAX_LOOKBACK) {
        clusterStartIdx = idx;
      } else {
        break;
      }
    }

    const startIdx = Math.max(0, clusterStartIdx - ERROR_WINDOW_CONTEXT_BEFORE);
    const endIdx = Math.min(effectiveLines.length, lastMarkerIdx + ERROR_WINDOW_CONTEXT_AFTER + 1);
    const excerpt = capExcerptToLimit(effectiveLines.slice(startIdx, endIdx).join("\n"), maxChars);
    return excerpt || null;
  }

  const fallback = capExcerptToLimit(effectiveLines.join("\n"), maxChars);
  return fallback || null;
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
 * Web `fetch`-based GitHub REST API client for opening pull requests, posting PR comments,
 * and fetching failed GitHub Actions check-run logs.
 * Enforces a non-default head branch guard (ADR-006) and never logs tokens.
 */
export function createGitHubAdapter(options: GitHubAdapterOptions): GitHubAdapter {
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

    async fetchFailedCheckLogs(input: FetchFailedCheckLogsInput): Promise<string | null> {
      const owner = input.owner.trim();
      const repo = input.repo.trim();
      const commitSha = input.commitSha.trim();
      if (!token || !owner || !repo || !commitSha) {
        return null;
      }

      const authHeaders = {
        Authorization: `Bearer ${token}`,
        Accept: GITHUB_ACCEPT_HEADER,
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": GITHUB_USER_AGENT,
      };

      try {
        const checkRunsUrl = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(commitSha)}/check-runs?status=completed`;
        const checkRunsResponse = await fetchImpl(checkRunsUrl, {
          method: "GET",
          headers: authHeaders,
        });
        if (!checkRunsResponse.ok) {
          return null;
        }

        const checkRunsData = (await checkRunsResponse.json()) as {
          check_runs?: Array<{ id?: unknown; conclusion?: unknown }>;
        };
        const failedRun = checkRunsData.check_runs?.find(
          (run) =>
            typeof run.id === "number" &&
            typeof run.conclusion === "string" &&
            FAILED_CHECK_CONCLUSIONS.has(run.conclusion),
        );
        if (!failedRun || typeof failedRun.id !== "number") {
          return null;
        }

        const jobLogsUrl = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/jobs/${failedRun.id}/logs`;
        const jobLogsResponse = await fetchImpl(jobLogsUrl, {
          method: "GET",
          headers: authHeaders,
          redirect: "manual",
        });

        let rawLog: string;
        if (jobLogsResponse.status >= 300 && jobLogsResponse.status < 400) {
          const location = jobLogsResponse.headers.get("location")?.trim();
          if (!location) {
            return null;
          }

          // Follow the signed blob URL WITHOUT Authorization; Azure Blob rejects GitHub Bearer auth with 400.
          const blobResponse = await fetchImpl(location, {
            method: "GET",
            headers: {
              "User-Agent": GITHUB_USER_AGENT,
            },
          });
          if (!blobResponse.ok) {
            return null;
          }
          rawLog = await blobResponse.text();
        } else if (jobLogsResponse.ok) {
          rawLog = await jobLogsResponse.text();
        } else {
          return null;
        }

        return extractFailedCheckLogExcerpt(rawLog);
      } catch {
        return null;
      }
    },

    async getPullRequestHeadBranch(input: GetPullRequestHeadBranchInput): Promise<string | null> {
      const owner = input.owner.trim();
      const repo = input.repo.trim();
      if (!token || !owner || !repo || !Number.isInteger(input.prNumber) || input.prNumber <= 0) {
        return null;
      }

      const url = `${apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${input.prNumber}`;

      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: GITHUB_ACCEPT_HEADER,
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
            "User-Agent": GITHUB_USER_AGENT,
          },
        });
        if (!response.ok) {
          return null;
        }

        const data = (await response.json()) as {
          head?: { ref?: unknown };
        };
        if (typeof data.head?.ref !== "string") {
          return null;
        }

        const normalized = normalizeBranchName(data.head.ref);
        return normalized.length > 0 ? normalized : null;
      } catch {
        return null;
      }
    },

    isConfigured(): boolean {
      return token.length > 0;
    },

    async listAccessibleRepositories(
      listOptions?: ListGitHubRepositoriesOptions,
    ): Promise<GitHubRepositorySummary[]> {
      if (!token) {
        throw new GitHubAdapterError(
          "GITHUB_TOKEN_MISSING",
          "GitHub token (GITHUB_TOKEN) is not configured.",
        );
      }

      const limit = Math.max(1, Math.min(100, listOptions?.limit ?? 100));
      const query = listOptions?.query?.trim().toLowerCase() ?? "";
      const url = `${apiBaseUrl}/user/repos?sort=pushed&direction=desc&per_page=100&affiliation=owner,collaborator,organization_member`;

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: GITHUB_ACCEPT_HEADER,
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
            "User-Agent": GITHUB_USER_AGENT,
          },
        });
      } catch (error) {
        const detail =
          error instanceof Error && error.message
            ? `: ${sanitizeMessage(error.message, token)}`
            : "";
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

      let rawData: unknown;
      try {
        rawData = await response.json();
      } catch {
        throw new GitHubAdapterError(
          "GITHUB_RESPONSE_INVALID",
          "GitHub API returned a non-JSON response body.",
          { status: response.status },
        );
      }

      if (!Array.isArray(rawData)) {
        throw new GitHubAdapterError(
          "GITHUB_RESPONSE_INVALID",
          "GitHub API returned an unexpected repository list payload.",
          { status: response.status },
        );
      }

      const repos: GitHubRepositorySummary[] = [];
      for (const item of rawData) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const record = item as {
          id?: unknown;
          name?: unknown;
          full_name?: unknown;
          owner?: { login?: unknown };
          default_branch?: unknown;
          private?: unknown;
          description?: unknown;
          html_url?: unknown;
          language?: unknown;
          pushed_at?: unknown;
        };

        if (
          typeof record.id !== "number" ||
          typeof record.name !== "string" ||
          typeof record.full_name !== "string" ||
          typeof record.owner?.login !== "string" ||
          typeof record.html_url !== "string"
        ) {
          continue;
        }

        const defaultBranch =
          typeof record.default_branch === "string" && record.default_branch.trim().length > 0
            ? normalizeBranchName(record.default_branch)
            : "main";

        const summary: GitHubRepositorySummary = {
          id: record.id,
          name: record.name,
          fullName: record.full_name,
          owner: record.owner.login,
          defaultBranch: defaultBranch || "main",
          private: Boolean(record.private),
          description:
            typeof record.description === "string" && record.description.trim().length > 0
              ? record.description.trim()
              : null,
          htmlUrl: record.html_url,
          language:
            typeof record.language === "string" && record.language.trim().length > 0
              ? record.language.trim()
              : null,
          pushedAt:
            typeof record.pushed_at === "string" && record.pushed_at.trim().length > 0
              ? record.pushed_at.trim()
              : null,
        };

        if (query.length > 0) {
          const haystack = [
            summary.fullName,
            summary.name,
            summary.owner,
            summary.description ?? "",
            summary.language ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(query)) {
            continue;
          }
        }

        repos.push(summary);
        if (repos.length >= limit) {
          break;
        }
      }

      return repos;
    },
  };
}
