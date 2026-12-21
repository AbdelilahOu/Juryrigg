import {
  ArtifactsAdapterError,
  ensureArtifactsRepoHandle,
  getArtifactsErrorCode,
  parseArtifactsRepoName,
  type ArtifactsImportOptions,
  type ArtifactsImportParams,
  type ArtifactsImportResult,
} from "./artifacts";

const DEFAULT_WRITE_TOKEN_TTL_SECONDS = 300;
const MIN_TOKEN_TTL_SECONDS = 60;
const MAX_TOKEN_TTL_SECONDS = 31_536_000;

export type ArtifactsWorkspaceErrorCode =
  | "ARTIFACTS_UNCONFIGURED"
  | "INVALID_INPUT"
  | "INVALID_TTL"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "OPERATION_IN_PROGRESS"
  | "ARTIFACTS_OPERATION_FAILED";

export class ArtifactsWorkspaceError extends Error {
  readonly code: ArtifactsWorkspaceErrorCode;
  readonly artifactsCode?: string;

  constructor(
    code: ArtifactsWorkspaceErrorCode,
    message: string,
    options?: ErrorOptions & { artifactsCode?: string },
  ) {
    super(message, options);
    this.name = "ArtifactsWorkspaceError";
    this.code = code;
    this.artifactsCode = options?.artifactsCode;
  }
}

export interface ArtifactsWorkspaceForkResult {
  id: string;
  name: string;
  defaultBranch: string;
  remote: string;
}

export interface ArtifactsWorkspaceTokenResult {
  id: string;
  plaintext: string;
  scope: "read" | "write";
  expiresAt: string;
}

export interface ArtifactsWorkspaceRepoHandle {
  fork(
    name: string,
    opts?: {
      description?: string;
      readOnly?: boolean;
      defaultBranchOnly?: boolean;
    },
  ): Promise<{
    id: string;
    name: string;
    description: string | null;
    defaultBranch: string;
    remote: string;
    token: string;
  }>;
  createToken(scope?: "write" | "read", ttl?: number): Promise<ArtifactsWorkspaceTokenResult>;
  [Symbol.dispose]?(): void;
}

export interface ArtifactsWorkspaceBinding {
  get(name: string): Promise<ArtifactsWorkspaceRepoHandle>;
  import?(params: ArtifactsImportParams): Promise<ArtifactsImportResult>;
  delete(name: string): Promise<boolean>;
}

export interface ArtifactsWorkspaceAdapterOptions extends ArtifactsImportOptions {}

export interface CreateShallowForkInput {
  sourceRepoName: string;
  sourceRepo?: {
    owner: string;
    repo: string;
    branch?: string;
  };
  targetRepoName: string;
  description?: string;
  defaultBranchOnly?: boolean;
}

export interface MintWriteTokenInput {
  repoName: string;
  ttlSeconds?: number;
}

export interface DeleteEphemeralRepoInput {
  repoName: string;
}

export interface ArtifactsWorkspacePort {
  createShallowFork(input: CreateShallowForkInput): Promise<ArtifactsWorkspaceForkResult>;
  mintWriteToken(input: MintWriteTokenInput): Promise<ArtifactsWorkspaceTokenResult>;
  deleteEphemeralRepo(input: DeleteEphemeralRepoInput): Promise<boolean>;
}

function mapArtifactsError(operation: string, error: unknown): ArtifactsWorkspaceError {
  if (error instanceof ArtifactsWorkspaceError) {
    return error;
  }

  if (error instanceof ArtifactsAdapterError) {
    if (error.code === "IMPORT_IN_PROGRESS") {
      return new ArtifactsWorkspaceError("OPERATION_IN_PROGRESS", error.message, {
        artifactsCode: error.artifactsCode ?? "IMPORT_IN_PROGRESS",
      });
    }
    if (error.code === "IMPORT_FAILED") {
      return new ArtifactsWorkspaceError("ARTIFACTS_OPERATION_FAILED", error.message, {
        artifactsCode: error.artifactsCode,
      });
    }
  }

  const artifactsCode = getArtifactsErrorCode(error);
  const suffix = artifactsCode ? ` (${artifactsCode})` : "";

  if (artifactsCode === "NOT_FOUND") {
    return new ArtifactsWorkspaceError(
      "NOT_FOUND",
      `Cloudflare Artifacts ${operation} failed: repository not found${suffix}.`,
      { artifactsCode },
    );
  }
  if (artifactsCode === "ALREADY_EXISTS") {
    return new ArtifactsWorkspaceError(
      "ALREADY_EXISTS",
      `Cloudflare Artifacts ${operation} failed: target repository already exists${suffix}.`,
      { artifactsCode },
    );
  }
  if (
    artifactsCode === "FORK_IN_PROGRESS" ||
    artifactsCode === "IMPORT_IN_PROGRESS" ||
    artifactsCode === "CREATE_IN_PROGRESS"
  ) {
    return new ArtifactsWorkspaceError(
      "OPERATION_IN_PROGRESS",
      `Cloudflare Artifacts ${operation} cannot proceed while another operation is in progress${suffix}.`,
      { artifactsCode },
    );
  }
  if (artifactsCode === "INVALID_TTL") {
    return new ArtifactsWorkspaceError(
      "INVALID_TTL",
      `Cloudflare Artifacts ${operation} rejected token TTL${suffix}.`,
      { artifactsCode },
    );
  }
  if (artifactsCode === "INVALID_INPUT" || artifactsCode === "INVALID_REPO_NAME") {
    return new ArtifactsWorkspaceError(
      "INVALID_INPUT",
      `Cloudflare Artifacts ${operation} rejected input${suffix}.`,
      { artifactsCode },
    );
  }

  return new ArtifactsWorkspaceError(
    "ARTIFACTS_OPERATION_FAILED",
    `Cloudflare Artifacts ${operation} failed${suffix}.`,
    { artifactsCode: artifactsCode ?? undefined },
  );
}

function assertNonEmptyRepoName(name: string, label: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new ArtifactsWorkspaceError("INVALID_INPUT", `${label} must be a non-empty repo name.`);
  }
  return trimmed;
}

/**
 * Wraps the optional Cloudflare `ARTIFACTS` binding for post-approval workspace
 * mutations: shallow fork creation, short-lived write token minting, and
 * ephemeral repository cleanup (ADR-005, ADR-007).
 */
export function createArtifactsWorkspaceAdapter(
  binding: Artifacts | ArtifactsWorkspaceBinding | null | undefined,
  options: ArtifactsWorkspaceAdapterOptions = {},
): ArtifactsWorkspacePort {
  if (!binding) {
    const throwUnconfigured = async (): Promise<never> => {
      throw new ArtifactsWorkspaceError(
        "ARTIFACTS_UNCONFIGURED",
        "Cloudflare Artifacts binding (ARTIFACTS) is not configured.",
      );
    };

    return {
      createShallowFork: throwUnconfigured,
      mintWriteToken: throwUnconfigured,
      deleteEphemeralRepo: throwUnconfigured,
    };
  }

  const workspaceBinding = binding as ArtifactsWorkspaceBinding;

  return {
    async createShallowFork(input: CreateShallowForkInput): Promise<ArtifactsWorkspaceForkResult> {
      const sourceRepoName = assertNonEmptyRepoName(input.sourceRepoName, "sourceRepoName");
      const targetRepoName = assertNonEmptyRepoName(input.targetRepoName, "targetRepoName");
      const resolvedSource = input.sourceRepo ?? parseArtifactsRepoName(sourceRepoName);

      let sourceRepo: ArtifactsWorkspaceRepoHandle;
      try {
        sourceRepo = resolvedSource
          ? await ensureArtifactsRepoHandle(
              workspaceBinding,
              {
                repoName: sourceRepoName,
                owner: resolvedSource.owner,
                repo: resolvedSource.repo,
                branch: input.sourceRepo?.branch,
              },
              options,
            )
          : await workspaceBinding.get(sourceRepoName);
      } catch (error) {
        throw mapArtifactsError("get", error);
      }

      const forkOptions = {
        description: input.description,
        readOnly: false,
        defaultBranchOnly: input.defaultBranchOnly ?? true,
      };

      try {
        const result = await sourceRepo.fork(targetRepoName, forkOptions);

        return {
          id: result.id,
          name: result.name,
          defaultBranch: result.defaultBranch,
          remote: result.remote,
        };
      } catch (error) {
        if (getArtifactsErrorCode(error) !== "ALREADY_EXISTS") {
          throw mapArtifactsError("fork", error);
        }

        try {
          await workspaceBinding.delete(targetRepoName);
        } catch (deleteError) {
          if (getArtifactsErrorCode(deleteError) !== "NOT_FOUND") {
            throw mapArtifactsError("delete", deleteError);
          }
        }

        try {
          const retried = await sourceRepo.fork(targetRepoName, forkOptions);
          return {
            id: retried.id,
            name: retried.name,
            defaultBranch: retried.defaultBranch,
            remote: retried.remote,
          };
        } catch (retryError) {
          throw mapArtifactsError("fork", retryError);
        }
      } finally {
        sourceRepo[Symbol.dispose]?.();
      }
    },

    async mintWriteToken(input: MintWriteTokenInput): Promise<ArtifactsWorkspaceTokenResult> {
      const repoName = assertNonEmptyRepoName(input.repoName, "repoName");
      const ttlSeconds = input.ttlSeconds ?? DEFAULT_WRITE_TOKEN_TTL_SECONDS;

      if (
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < MIN_TOKEN_TTL_SECONDS ||
        ttlSeconds > MAX_TOKEN_TTL_SECONDS
      ) {
        throw new ArtifactsWorkspaceError(
          "INVALID_TTL",
          `Token TTL must be an integer between ${MIN_TOKEN_TTL_SECONDS} and ${MAX_TOKEN_TTL_SECONDS} seconds.`,
        );
      }

      let repo: ArtifactsWorkspaceRepoHandle;
      try {
        repo = await workspaceBinding.get(repoName);
      } catch (error) {
        throw mapArtifactsError("get", error);
      }

      try {
        const token = await repo.createToken("write", ttlSeconds);
        return {
          id: token.id,
          plaintext: token.plaintext,
          scope: token.scope,
          expiresAt: token.expiresAt,
        };
      } catch (error) {
        throw mapArtifactsError("createToken", error);
      } finally {
        repo[Symbol.dispose]?.();
      }
    },

    async deleteEphemeralRepo(input: DeleteEphemeralRepoInput): Promise<boolean> {
      const repoName = assertNonEmptyRepoName(input.repoName, "repoName");

      try {
        return await workspaceBinding.delete(repoName);
      } catch (error) {
        if (getArtifactsErrorCode(error) === "NOT_FOUND") {
          return false;
        }
        throw mapArtifactsError("delete", error);
      }
    },
  };
}
