import * as isomorphicGit from "isomorphic-git";
import type {
  GitHttpRequest,
  GitHttpResponse,
  HttpClient,
  PromiseFsClient,
  PushResult,
} from "isomorphic-git";

const DEFAULT_MAX_REPO_BYTES = 25 * 1024 * 1024; // 25 MB ADR-008 safety guard
const DEFAULT_AUTHOR = {
  name: "Juryrigg Bot",
  email: "juryrigg@users.noreply.github.com",
};
const PROTECTED_BRANCH_NAMES = new Set(["main", "master"]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type GitRuntimeErrorCode =
  | "AUTH_TOKEN_MISSING"
  | "PROTECTED_BRANCH"
  | "INVALID_INPUT"
  | "REPO_SIZE_LIMIT_EXCEEDED"
  | "PATCH_APPLY_FAILED"
  | "GIT_OPERATION_FAILED"
  | "GIT_PUSH_REJECTED";

export class GitRuntimeError extends Error {
  readonly code: GitRuntimeErrorCode;

  constructor(code: GitRuntimeErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "GitRuntimeError";
    this.code = code;
  }
}

export interface MemoryFsStat {
  type: "file" | "dir" | "symlink";
  mode: number;
  size: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
  uid: number;
  gid: number;
  dev: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface MemoryFsClient extends PromiseFsClient {
  getTotalBytes(): number;
  listFiles(): string[];
}

export interface MemoryFsOptions {
  maxTotalBytes?: number;
}

interface FsNodeFile {
  type: "file";
  content: Uint8Array;
  mode: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
}

interface FsNodeDir {
  type: "dir";
  mode: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
}

interface FsNodeSymlink {
  type: "symlink";
  target: string;
  mode: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
}

type FsNode = FsNodeFile | FsNodeDir | FsNodeSymlink;

function createFsError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function normalizePosixPath(inputPath: string): string {
  const raw = inputPath.replace(/\\/g, "/");
  const segments = raw.split("/");
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      stack.pop();
    } else {
      stack.push(segment);
    }
  }
  return `/${stack.join("/")}`;
}

function dirnamePosix(normalizedPath: string): string {
  if (normalizedPath === "/") {
    return "/";
  }
  const lastSlash = normalizedPath.lastIndexOf("/");
  return lastSlash <= 0 ? "/" : normalizedPath.slice(0, lastSlash);
}

function toUint8Array(data: string | Uint8Array | ArrayBufferView): Uint8Array {
  if (typeof data === "string") {
    return textEncoder.encode(data);
  }
  if (data instanceof Uint8Array) {
    return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  }
  return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
}

function toStat(node: FsNode): MemoryFsStat {
  const size =
    node.type === "file"
      ? node.content.byteLength
      : node.type === "symlink"
        ? textEncoder.encode(node.target).byteLength
        : 0;

  return {
    type: node.type,
    mode: node.mode,
    size,
    ino: node.ino,
    mtimeMs: node.mtimeMs,
    ctimeMs: node.ctimeMs,
    uid: 1,
    gid: 1,
    dev: 1,
    isFile: () => node.type === "file",
    isDirectory: () => node.type === "dir",
    isSymbolicLink: () => node.type === "symlink",
  };
}

/**
 * Minimal POSIX-like in-memory `PromiseFsClient` for running `isomorphic-git`
 * inside a Cloudflare Worker isolate with a configurable memory ceiling (ADR-008).
 */
export function createMemoryFs(options: MemoryFsOptions = {}): MemoryFsClient {
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_REPO_BYTES;
  let nextIno = 1;
  let totalBytes = 0;

  const now = Date.now();
  const nodes = new Map<string, FsNode>([
    [
      "/",
      {
        type: "dir",
        mode: 0o040755,
        ino: nextIno++,
        mtimeMs: now,
        ctimeMs: now,
      },
    ],
  ]);

  function resolveSymlinkPath(path: string, depth = 0): string {
    if (depth > 16) {
      throw createFsError("ELOOP", `Too many symbolic links encountered: ${path}`);
    }
    const normalized = normalizePosixPath(path);
    const node = nodes.get(normalized);
    if (node && node.type === "symlink") {
      const targetPath = node.target.startsWith("/")
        ? node.target
        : `${dirnamePosix(normalized)}/${node.target}`;
      return resolveSymlinkPath(targetPath, depth + 1);
    }
    return normalized;
  }

  function ensureDirExists(dirPath: string): void {
    const normalized = normalizePosixPath(dirPath);
    const existing = nodes.get(normalized);
    if (!existing) {
      throw createFsError("ENOENT", `ENOENT: no such file or directory, '${normalized}'`);
    }
    if (existing.type !== "dir") {
      throw createFsError("ENOTDIR", `ENOTDIR: not a directory, '${normalized}'`);
    }
  }

  const promises = {
    async readFile(
      filePath: string,
      opts?: string | { encoding?: string | null },
    ): Promise<string | Uint8Array> {
      const resolved = resolveSymlinkPath(filePath);
      const node = nodes.get(resolved);
      if (!node) {
        throw createFsError("ENOENT", `ENOENT: no such file or directory, open '${resolved}'`);
      }
      if (node.type === "dir") {
        throw createFsError(
          "EISDIR",
          `EISDIR: illegal operation on a directory, read '${resolved}'`,
        );
      }
      if (node.type === "symlink") {
        throw createFsError("ENOENT", `ENOENT: broken symlink '${resolved}'`);
      }

      const encoding = typeof opts === "string" ? opts : opts?.encoding;
      if (encoding === "utf8" || encoding === "utf-8") {
        return textDecoder.decode(node.content);
      }
      return new Uint8Array(node.content);
    },

    async writeFile(
      filePath: string,
      data: string | Uint8Array | ArrayBufferView,
      opts?: string | { mode?: number; encoding?: string },
    ): Promise<void> {
      const normalized = normalizePosixPath(filePath);
      const parent = dirnamePosix(normalized);
      ensureDirExists(parent);

      const existing = nodes.get(normalized);
      if (existing && existing.type === "dir") {
        throw createFsError(
          "EISDIR",
          `EISDIR: illegal operation on a directory, open '${normalized}'`,
        );
      }

      const bytes = toUint8Array(data);
      const previousSize = existing && existing.type === "file" ? existing.content.byteLength : 0;
      const nextTotalBytes = totalBytes - previousSize + bytes.byteLength;

      if (nextTotalBytes > maxTotalBytes) {
        throw new GitRuntimeError(
          "REPO_SIZE_LIMIT_EXCEEDED",
          `In-memory repository size (${nextTotalBytes} bytes) exceeded limit (${maxTotalBytes} bytes).`,
        );
      }

      totalBytes = nextTotalBytes;
      const timestamp = Date.now();
      const mode =
        typeof opts === "object" && opts !== null && typeof opts.mode === "number"
          ? opts.mode
          : (existing?.mode ?? 0o100644);

      nodes.set(normalized, {
        type: "file",
        content: bytes,
        mode,
        ino: existing?.ino ?? nextIno++,
        mtimeMs: timestamp,
        ctimeMs: existing?.ctimeMs ?? timestamp,
      });
    },

    async unlink(filePath: string): Promise<void> {
      const normalized = normalizePosixPath(filePath);
      const existing = nodes.get(normalized);
      if (!existing) {
        throw createFsError("ENOENT", `ENOENT: no such file or directory, unlink '${normalized}'`);
      }
      if (existing.type === "dir") {
        throw createFsError(
          "EISDIR",
          `EISDIR: illegal operation on a directory, unlink '${normalized}'`,
        );
      }
      if (existing.type === "file") {
        totalBytes -= existing.content.byteLength;
      }
      nodes.delete(normalized);
    },

    async readdir(dirPath: string): Promise<string[]> {
      const resolved = resolveSymlinkPath(dirPath);
      ensureDirExists(resolved);

      const prefix = resolved === "/" ? "/" : `${resolved}/`;
      const children: string[] = [];

      for (const candidate of nodes.keys()) {
        if (candidate === resolved || !candidate.startsWith(prefix)) {
          continue;
        }
        const rest = candidate.slice(prefix.length);
        if (!rest.includes("/")) {
          children.push(rest);
        }
      }

      return children.sort();
    },

    async mkdir(
      dirPath: string,
      opts?: number | { recursive?: boolean; mode?: number },
    ): Promise<void> {
      const normalized = normalizePosixPath(dirPath);
      const recursive = typeof opts === "object" && opts !== null ? Boolean(opts.recursive) : false;
      const mode =
        typeof opts === "number"
          ? opts
          : typeof opts === "object" && opts !== null && typeof opts.mode === "number"
            ? opts.mode
            : 0o040755;

      const existing = nodes.get(normalized);
      if (existing) {
        if (recursive && existing.type === "dir") {
          return;
        }
        throw createFsError("EEXIST", `EEXIST: file already exists, mkdir '${normalized}'`);
      }

      if (recursive) {
        const parts = normalized.split("/").filter(Boolean);
        let current = "";
        for (const part of parts) {
          current = `${current}/${part}`;
          const node = nodes.get(current);
          if (!node) {
            const timestamp = Date.now();
            nodes.set(current, {
              type: "dir",
              mode,
              ino: nextIno++,
              mtimeMs: timestamp,
              ctimeMs: timestamp,
            });
          } else if (node.type !== "dir") {
            throw createFsError("ENOTDIR", `ENOTDIR: not a directory, mkdir '${current}'`);
          }
        }
        return;
      }

      const parent = dirnamePosix(normalized);
      ensureDirExists(parent);
      const timestamp = Date.now();
      nodes.set(normalized, {
        type: "dir",
        mode,
        ino: nextIno++,
        mtimeMs: timestamp,
        ctimeMs: timestamp,
      });
    },

    async rmdir(dirPath: string): Promise<void> {
      const normalized = normalizePosixPath(dirPath);
      if (normalized === "/") {
        throw createFsError("EBUSY", "EBUSY: cannot remove root directory '/'");
      }
      ensureDirExists(normalized);

      const prefix = `${normalized}/`;
      for (const candidate of nodes.keys()) {
        if (candidate.startsWith(prefix)) {
          throw createFsError("ENOTEMPTY", `ENOTEMPTY: directory not empty, rmdir '${normalized}'`);
        }
      }
      nodes.delete(normalized);
    },

    async stat(targetPath: string): Promise<MemoryFsStat> {
      const resolved = resolveSymlinkPath(targetPath);
      const node = nodes.get(resolved);
      if (!node) {
        throw createFsError("ENOENT", `ENOENT: no such file or directory, stat '${resolved}'`);
      }
      return toStat(node);
    },

    async lstat(targetPath: string): Promise<MemoryFsStat> {
      const normalized = normalizePosixPath(targetPath);
      const node = nodes.get(normalized);
      if (!node) {
        throw createFsError("ENOENT", `ENOENT: no such file or directory, lstat '${normalized}'`);
      }
      return toStat(node);
    },

    async readlink(targetPath: string): Promise<string> {
      const normalized = normalizePosixPath(targetPath);
      const node = nodes.get(normalized);
      if (!node) {
        throw createFsError(
          "ENOENT",
          `ENOENT: no such file or directory, readlink '${normalized}'`,
        );
      }
      if (node.type !== "symlink") {
        throw createFsError("EINVAL", `EINVAL: invalid argument, readlink '${normalized}'`);
      }
      return node.target;
    },

    async symlink(target: string, linkPath: string): Promise<void> {
      const normalized = normalizePosixPath(linkPath);
      const parent = dirnamePosix(normalized);
      ensureDirExists(parent);

      if (nodes.has(normalized)) {
        throw createFsError("EEXIST", `EEXIST: file already exists, symlink '${normalized}'`);
      }

      const timestamp = Date.now();
      nodes.set(normalized, {
        type: "symlink",
        target,
        mode: 0o120777,
        ino: nextIno++,
        mtimeMs: timestamp,
        ctimeMs: timestamp,
      });
    },

    async chmod(targetPath: string, mode: number): Promise<void> {
      const resolved = resolveSymlinkPath(targetPath);
      const node = nodes.get(resolved);
      if (!node) {
        throw createFsError("ENOENT", `ENOENT: no such file or directory, chmod '${resolved}'`);
      }
      node.mode = mode;
      node.mtimeMs = Date.now();
    },
  };

  return {
    promises,
    getTotalBytes: () => totalBytes,
    listFiles: () =>
      Array.from(nodes.entries())
        .filter(([, node]) => node.type === "file")
        .map(([path]) => path)
        .sort(),
  };
}

/**
 * Strips the `?expires=<unix_seconds>` suffix from Cloudflare Artifacts tokens
 * before using the secret as a Git Smart HTTP Basic Auth password (ADR-008).
 */
export function stripArtifactsTokenExpiry(token: string): string {
  const trimmed = token.trim();
  const expiresIdx = trimmed.indexOf("?expires=");
  if (expiresIdx !== -1) {
    return trimmed.slice(0, expiresIdx);
  }
  return trimmed;
}

async function collectAsyncBody(
  body?: AsyncIterableIterator<Uint8Array>,
): Promise<Uint8Array | undefined> {
  if (!body) {
    return undefined;
  }
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  for await (const chunk of body) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    chunks.push(bytes);
    totalLength += bytes.byteLength;
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function* singleChunkIterator(bytes: Uint8Array): AsyncIterableIterator<Uint8Array> {
  if (bytes.byteLength > 0) {
    yield bytes;
  }
}

/**
 * Web `fetch`-backed `HttpClient` for `isomorphic-git` inside Cloudflare Workers.
 */
export function createFetchHttpClient(fetchImpl: typeof fetch = globalThis.fetch): HttpClient {
  return {
    async request(req: GitHttpRequest): Promise<GitHttpResponse> {
      const method = (req.method ?? "GET").toUpperCase();
      const bodyBytes =
        method === "GET" || method === "HEAD" ? undefined : await collectAsyncBody(req.body);

      const response = await fetchImpl(req.url, {
        method,
        headers: req.headers,
        body: bodyBytes,
        signal: req.signal,
      });

      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });

      const responseBuffer = new Uint8Array(await response.arrayBuffer());

      return {
        url: response.url || req.url,
        method,
        headers,
        body: singleChunkIterator(responseBuffer),
        statusCode: response.status,
        statusMessage: response.statusText,
      };
    },
  };
}

export interface DiffApplyFileSystem {
  readFile(relativePath: string): Promise<string | null>;
  writeFile(relativePath: string, content: string): Promise<void>;
  deleteFile(relativePath: string): Promise<void>;
}

export interface ApplyDiffResult {
  modifiedFiles: string[];
  deletedFiles: string[];
}

export type ApplyDiffFn = (args: {
  unifiedDiff: string;
  fs: DiffApplyFileSystem;
}) => Promise<ApplyDiffResult>;

interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

interface ParsedFileDiff {
  oldPath: string | null;
  newPath: string | null;
  hunks: ParsedHunk[];
}

function sanitizeDiffFilePath(rawPath: string): string {
  const withoutTab = rawPath.split("\t")[0]?.trim() ?? "";
  const stripped = withoutTab.replace(/^[ab]\//, "");
  if (
    !stripped ||
    stripped.startsWith("/") ||
    stripped.includes("\\") ||
    stripped.split("/").some((part) => part === ".." || part === ".git")
  ) {
    throw new GitRuntimeError(
      "PATCH_APPLY_FAILED",
      `Unsafe file path in unified diff: "${rawPath}".`,
    );
  }
  return stripped;
}

function parseUnifiedDiff(unifiedDiff: string): ParsedFileDiff[] {
  const normalized = unifiedDiff.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const files: ParsedFileDiff[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.startsWith("--- ")) {
      i++;
      continue;
    }

    const oldHeader = line.slice(4).trim();
    const nextLine = lines[i + 1] ?? "";
    if (!nextLine.startsWith("+++ ")) {
      throw new GitRuntimeError(
        "PATCH_APPLY_FAILED",
        "Malformed unified diff: missing +++ header.",
      );
    }
    const newHeader = nextLine.slice(4).trim();

    const oldPath = oldHeader === "/dev/null" ? null : sanitizeDiffFilePath(oldHeader);
    const newPath = newHeader === "/dev/null" ? null : sanitizeDiffFilePath(newHeader);

    i += 2;
    const hunks: ParsedHunk[] = [];

    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (current.startsWith("--- ") || current.startsWith("diff --git ")) {
        break;
      }
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(current);
      if (!match) {
        i++;
        continue;
      }

      const oldStart = Number.parseInt(match[1] ?? "0", 10);
      const oldCount = match[2] === undefined ? 1 : Number.parseInt(match[2], 10);
      const newStart = Number.parseInt(match[3] ?? "0", 10);
      const newCount = match[4] === undefined ? 1 : Number.parseInt(match[4], 10);

      i++;
      const hunkLines: string[] = [];
      while (i < lines.length) {
        const hunkLine = lines[i] ?? "";
        if (
          hunkLine.startsWith("@@ ") ||
          hunkLine.startsWith("--- ") ||
          hunkLine.startsWith("diff --git ")
        ) {
          break;
        }
        if (
          hunkLine.startsWith(" ") ||
          hunkLine.startsWith("+") ||
          hunkLine.startsWith("-") ||
          hunkLine.startsWith("\\ No newline at end of file")
        ) {
          hunkLines.push(hunkLine);
          i++;
        } else if (hunkLine === "" && i === lines.length - 1) {
          i++;
        } else {
          break;
        }
      }

      hunks.push({ oldStart, oldCount, newStart, newCount, lines: hunkLines });
    }

    files.push({ oldPath, newPath, hunks });
  }

  if (files.length === 0) {
    throw new GitRuntimeError("PATCH_APPLY_FAILED", "Unified diff contains no file patches.");
  }

  return files;
}

function applyHunksToContent(
  originalContent: string,
  hunks: ParsedHunk[],
  filePath: string,
): string {
  const hadTrailingNewline = originalContent.endsWith("\n");
  const sourceLines =
    originalContent.length === 0
      ? []
      : hadTrailingNewline
        ? originalContent.slice(0, -1).split("\n")
        : originalContent.split("\n");

  const outputLines: string[] = [];
  let sourceIndex = 0;

  for (const hunk of hunks) {
    const targetIndex = hunk.oldStart === 0 ? 0 : hunk.oldStart - 1;
    if (targetIndex < sourceIndex || targetIndex > sourceLines.length) {
      throw new GitRuntimeError(
        "PATCH_APPLY_FAILED",
        `Hunk start line ${hunk.oldStart} out of bounds for "${filePath}".`,
      );
    }

    while (sourceIndex < targetIndex) {
      outputLines.push(sourceLines[sourceIndex] ?? "");
      sourceIndex++;
    }

    for (const line of hunk.lines) {
      if (line.startsWith("\\ No newline at end of file")) {
        continue;
      }
      const prefix = line[0];
      const text = line.slice(1);
      if (prefix === " ") {
        if (sourceLines[sourceIndex] !== text) {
          throw new GitRuntimeError(
            "PATCH_APPLY_FAILED",
            `Context mismatch while applying patch to "${filePath}" at line ${sourceIndex + 1}.`,
          );
        }
        outputLines.push(text);
        sourceIndex++;
      } else if (prefix === "-") {
        if (sourceLines[sourceIndex] !== text) {
          throw new GitRuntimeError(
            "PATCH_APPLY_FAILED",
            `Deletion mismatch while applying patch to "${filePath}" at line ${sourceIndex + 1}.`,
          );
        }
        sourceIndex++;
      } else if (prefix === "+") {
        outputLines.push(text);
      }
    }
  }

  while (sourceIndex < sourceLines.length) {
    outputLines.push(sourceLines[sourceIndex] ?? "");
    sourceIndex++;
  }

  if (outputLines.length === 0) {
    return "";
  }
  return `${outputLines.join("\n")}\n`;
}

/**
 * Minimal built-in unified diff hunk applier used when no external `applyDiff`
 * callback is injected.
 */
export const applyMinimalUnifiedDiff: ApplyDiffFn = async ({ unifiedDiff, fs }) => {
  const fileDiffs = parseUnifiedDiff(unifiedDiff);
  const modifiedFiles: string[] = [];
  const deletedFiles: string[] = [];

  for (const fileDiff of fileDiffs) {
    if (fileDiff.newPath === null && fileDiff.oldPath !== null) {
      await fs.deleteFile(fileDiff.oldPath);
      deletedFiles.push(fileDiff.oldPath);
      continue;
    }

    const targetPath = fileDiff.newPath ?? fileDiff.oldPath;
    if (!targetPath) {
      throw new GitRuntimeError(
        "PATCH_APPLY_FAILED",
        "Diff entry is missing both old and new paths.",
      );
    }

    const existing = fileDiff.oldPath === null ? "" : await fs.readFile(fileDiff.oldPath);
    if (existing === null) {
      throw new GitRuntimeError(
        "PATCH_APPLY_FAILED",
        `Target file "${fileDiff.oldPath}" does not exist.`,
      );
    }

    const updated = applyHunksToContent(existing, fileDiff.hunks, targetPath);
    await fs.writeFile(targetPath, updated);
    modifiedFiles.push(targetPath);
  }

  return { modifiedFiles, deletedFiles };
};

export interface ApplyPatchAndPushInput {
  remoteUrl: string;
  authToken: string;
  authUsername?: string;
  pushUrl?: string;
  pushToken?: string;
  pushUsername?: string;
  baseBranch: string;
  targetBranch: string;
  unifiedDiff: string;
  commitMessage: string;
  author?: {
    name: string;
    email: string;
  };
  applyDiff?: ApplyDiffFn;
}

export interface ApplyPatchAndPushResult {
  commitSha: string;
  branch: string;
  modifiedFiles: string[];
  deletedFiles: string[];
}

export interface GitPatchRuntimePort {
  applyPatchAndPush(input: ApplyPatchAndPushInput): Promise<ApplyPatchAndPushResult>;
}

export interface IsomorphicGitLike {
  clone: typeof isomorphicGit.clone;
  branch: typeof isomorphicGit.branch;
  add: typeof isomorphicGit.add;
  remove: typeof isomorphicGit.remove;
  commit: typeof isomorphicGit.commit;
  push: typeof isomorphicGit.push;
}

export interface IsomorphicGitRuntimeOptions {
  fetchImpl?: typeof fetch;
  maxRepoBytes?: number;
  gitClient?: IsomorphicGitLike;
  applyDiff?: ApplyDiffFn;
}

function normalizeBranchName(branch: string): string {
  return branch.trim().replace(/^refs\/heads\//, "");
}

function sanitizeSecret(message: string, secrets: string[]): string {
  let sanitized = message;
  for (const secret of secrets) {
    if (secret) {
      sanitized = sanitized.split(secret).join("[REDACTED]");
    }
  }
  return sanitized;
}

/**
 * In-Worker `isomorphic-git` runtime (ADR-008): shallow-clones (`depth: 1`,
 * `singleBranch: true`) into an in-memory filesystem, creates a non-default
 * branch, applies a unified diff, creates a single squashed commit, and pushes
 * over Git Smart HTTP with `?expires=` stripped from Artifacts write tokens.
 */
export function createIsomorphicGitRuntime(
  options: IsomorphicGitRuntimeOptions = {},
): GitPatchRuntimePort {
  const git = options.gitClient ?? isomorphicGit;
  const defaultApplyDiff = options.applyDiff ?? applyMinimalUnifiedDiff;
  const maxRepoBytes = options.maxRepoBytes ?? DEFAULT_MAX_REPO_BYTES;
  const http = createFetchHttpClient(options.fetchImpl);

  return {
    async applyPatchAndPush(input: ApplyPatchAndPushInput): Promise<ApplyPatchAndPushResult> {
      const remoteUrl = input.remoteUrl.trim();
      const hasExplicitPushUrl = input.pushUrl !== undefined;
      const pushUrl = hasExplicitPushUrl ? input.pushUrl!.trim() : remoteUrl;
      const baseBranch = normalizeBranchName(input.baseBranch);
      const targetBranch = normalizeBranchName(input.targetBranch);
      const rawToken = input.authToken.trim();
      const strippedToken = stripArtifactsTokenExpiry(rawToken);
      const username = input.authUsername ?? "x";
      const hasExplicitPushToken = input.pushToken !== undefined;
      const rawPushToken = hasExplicitPushToken ? input.pushToken!.trim() : rawToken;
      const strippedPushToken = hasExplicitPushToken
        ? stripArtifactsTokenExpiry(rawPushToken)
        : strippedToken;
      const pushUsername =
        input.pushUsername ??
        (hasExplicitPushUrl || hasExplicitPushToken ? "x-access-token" : username);
      const author = input.author ?? DEFAULT_AUTHOR;
      const applyDiff = input.applyDiff ?? defaultApplyDiff;

      if (!remoteUrl) {
        throw new GitRuntimeError("INVALID_INPUT", "remoteUrl must be non-empty.");
      }
      if (hasExplicitPushUrl && !pushUrl) {
        throw new GitRuntimeError("INVALID_INPUT", "pushUrl must be non-empty when provided.");
      }
      if (!baseBranch || !targetBranch) {
        throw new GitRuntimeError(
          "INVALID_INPUT",
          "baseBranch and targetBranch must be non-empty.",
        );
      }
      if (PROTECTED_BRANCH_NAMES.has(targetBranch.toLowerCase()) || targetBranch === baseBranch) {
        throw new GitRuntimeError(
          "PROTECTED_BRANCH",
          `Refusing to push patch to protected or base branch "${targetBranch}".`,
        );
      }
      if (!strippedToken) {
        throw new GitRuntimeError("AUTH_TOKEN_MISSING", "Git authentication token is required.");
      }
      if (!strippedPushToken) {
        throw new GitRuntimeError(
          "AUTH_TOKEN_MISSING",
          "Git push authentication token is required.",
        );
      }
      if (!input.commitMessage.trim()) {
        throw new GitRuntimeError("INVALID_INPUT", "commitMessage must be non-empty.");
      }

      const fs = createMemoryFs({ maxTotalBytes: maxRepoBytes });
      const dir = "/repo";
      const secretsToRedact = [rawToken, strippedToken, rawPushToken, strippedPushToken].filter(
        (secret) => secret.length > 0,
      );
      const onCloneAuth = () => ({
        username,
        password: strippedToken,
      });
      const onPushAuth = () => ({
        username: pushUsername,
        password: strippedPushToken,
      });

      try {
        await fs.promises.mkdir(dir, { recursive: true });

        await git.clone({
          fs,
          http,
          dir,
          url: remoteUrl,
          ref: baseBranch,
          singleBranch: true,
          depth: 1,
          noTags: true,
          onAuth: onCloneAuth,
        });

        await git.branch({
          fs,
          dir,
          ref: targetBranch,
          checkout: true,
        });

        const diffFs: DiffApplyFileSystem = {
          async readFile(relativePath: string): Promise<string | null> {
            const fullPath = `${dir}/${relativePath}`;
            try {
              const content = await fs.promises.readFile(fullPath, "utf8");
              return typeof content === "string" ? content : textDecoder.decode(content);
            } catch (error) {
              if (
                typeof error === "object" &&
                error !== null &&
                "code" in error &&
                (error as { code?: unknown }).code === "ENOENT"
              ) {
                return null;
              }
              throw error;
            }
          },
          async writeFile(relativePath: string, content: string): Promise<void> {
            const fullPath = `${dir}/${relativePath}`;
            const parent = dirnamePosix(normalizePosixPath(fullPath));
            await fs.promises.mkdir(parent, { recursive: true });
            await fs.promises.writeFile(fullPath, content, "utf8");
          },
          async deleteFile(relativePath: string): Promise<void> {
            const fullPath = `${dir}/${relativePath}`;
            await fs.promises.unlink(fullPath);
          },
        };

        const { modifiedFiles, deletedFiles } = await applyDiff({
          unifiedDiff: input.unifiedDiff,
          fs: diffFs,
        });

        if (modifiedFiles.length === 0 && deletedFiles.length === 0) {
          throw new GitRuntimeError("PATCH_APPLY_FAILED", "Applied diff produced no file changes.");
        }

        for (const filepath of modifiedFiles) {
          await git.add({ fs, dir, filepath });
        }
        for (const filepath of deletedFiles) {
          await git.remove({ fs, dir, filepath });
        }

        const commitSha = await git.commit({
          fs,
          dir,
          message: input.commitMessage,
          author,
        });

        const pushResult: PushResult = await git.push({
          fs,
          http,
          dir,
          ...(hasExplicitPushUrl ? { url: pushUrl } : { remote: "origin" }),
          ref: targetBranch,
          remoteRef: targetBranch,
          force: false,
          onAuth: onPushAuth,
        });

        if (pushResult && pushResult.ok === false) {
          const detail = pushResult.error
            ? `: ${sanitizeSecret(pushResult.error, secretsToRedact)}`
            : "";
          throw new GitRuntimeError("GIT_PUSH_REJECTED", `Git push was rejected${detail}`);
        }

        return {
          commitSha,
          branch: targetBranch,
          modifiedFiles,
          deletedFiles,
        };
      } catch (error) {
        if (error instanceof GitRuntimeError) {
          throw error;
        }
        const detail =
          error instanceof Error && error.message
            ? `: ${sanitizeSecret(error.message, secretsToRedact)}`
            : "";
        throw new GitRuntimeError("GIT_OPERATION_FAILED", `Git patch operation failed${detail}`);
      }
    },
  };
}
