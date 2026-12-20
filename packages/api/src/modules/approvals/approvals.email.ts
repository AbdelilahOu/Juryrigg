import {
  approvalEmailContextSchema,
  approvalEmailMessageSchema,
  approvalEmailOptionsSchema,
  type ApprovalEmailContext,
  type ApprovalEmailMessage,
  type ApprovalEmailOptions,
} from "./approvals.schemas";

export const DEFAULT_MAX_DIFF_CHARS = 8_000;
export const DEFAULT_MAX_DIFF_LINES = 120;

const MAX_SUBJECT_LENGTH = 255;

export interface TruncatedDiffPreview {
  preview: string;
  truncated: boolean;
  totalLines: number;
  shownLines: number;
  totalChars: number;
}

/**
 * Escapes HTML special characters so untrusted incident summaries, diffs, and
 * metadata can never inject markup or scripts into approval emails.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely truncates an oversized unified diff by both line count and character
 * count while preserving a clear truncation indicator.
 */
export function truncateDiffPreview(
  diff: string,
  options: { maxChars?: number; maxLines?: number } = {},
): TruncatedDiffPreview {
  const maxChars = options.maxChars ?? DEFAULT_MAX_DIFF_CHARS;
  const maxLines = options.maxLines ?? DEFAULT_MAX_DIFF_LINES;

  const normalized = diff.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");
  const totalLines = allLines.length;
  const totalChars = normalized.length;

  let truncated = false;
  let candidateLines = allLines;

  if (candidateLines.length > maxLines) {
    candidateLines = candidateLines.slice(0, maxLines);
    truncated = true;
  }

  let preview = candidateLines.join("\n");
  if (preview.length > maxChars) {
    preview = preview.slice(0, maxChars);
    truncated = true;
  }

  const shownLines = preview.length === 0 ? 0 : preview.split("\n").length;

  if (truncated) {
    const notice = `\n... [diff truncated: showing ${shownLines} of ${totalLines} lines, ${preview.length} of ${totalChars} chars]`;
    preview = `${preview}${notice}`;
  }

  return {
    preview,
    truncated,
    totalLines,
    shownLines,
    totalChars,
  };
}

function sanitizeHeaderLine(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSubject(context: ApprovalEmailContext): string {
  const severityPrefix = context.severity ? `[${context.severity}] ` : "";
  const raw = `[Juryrigg] ${severityPrefix}Approve fix for ${context.serviceName}: ${context.incidentTitle}`;
  const cleaned = sanitizeHeaderLine(raw);
  if (cleaned.length <= MAX_SUBJECT_LENGTH) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_SUBJECT_LENGTH - 3)}...`;
}

function formatRefDetails(context: ApprovalEmailContext): string | null {
  const parts: string[] = [];
  if (context.ref) {
    parts.push(context.ref);
  }
  if (context.prNumber !== undefined) {
    parts.push(`PR #${context.prNumber}`);
  }
  if (context.commitSha) {
    parts.push(context.commitSha.slice(0, 12));
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatConfidencePercent(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}

function renderDiffHtmlLines(diffPreview: string): string {
  return diffPreview
    .split("\n")
    .map((line) => {
      const escaped = escapeHtml(line);
      if (line.startsWith("+") && !line.startsWith("+++")) {
        return `<span style="display:block;background:#ecfdf5;color:#065f46;padding:0 6px;">${escaped || " "}</span>`;
      }
      if (line.startsWith("-") && !line.startsWith("---")) {
        return `<span style="display:block;background:#fef2f2;color:#991b1b;padding:0 6px;">${escaped || " "}</span>`;
      }
      if (line.startsWith("@@")) {
        return `<span style="display:block;background:#eff6ff;color:#1d4ed8;padding:0 6px;">${escaped}</span>`;
      }
      if (line.startsWith("... [diff truncated:")) {
        return `<span style="display:block;color:#71717a;font-style:italic;padding:4px 6px 0;">${escaped}</span>`;
      }
      return `<span style="display:block;color:#27272a;padding:0 6px;">${escaped || " "}</span>`;
    })
    .join("");
}

function renderPlainText(
  context: ApprovalEmailContext,
  diffPreview: string,
  refDetails: string | null,
): string {
  const lines: string[] = [
    "JURYRIGG // HUMAN APPROVAL REQUIRED",
    "====================================",
    "",
    `Incident:   ${context.incidentTitle}`,
    `ID:         ${context.incidentId}`,
    `Service:    ${context.serviceName}`,
    `Repository: ${context.repoName}`,
  ];

  if (refDetails) {
    lines.push(`Ref:        ${refDetails}`);
  }
  if (context.severity) {
    lines.push(`Severity:   ${context.severity}`);
  }
  if (context.confidence !== undefined) {
    lines.push(`Confidence: ${formatConfidencePercent(context.confidence)}`);
  }
  lines.push(`Expires At: ${context.expiresAt}`);

  lines.push(
    "",
    "INCIDENT SUMMARY",
    "----------------",
    context.incidentSummary,
    "",
    "PROPOSED FIX (PASS 2)",
    "---------------------",
    context.diagnosisSummary,
    "",
    "UNIFIED DIFF PREVIEW",
    "--------------------",
    diffPreview,
    "",
    "ACTIONS",
    "-------",
    `Approve Fix: ${context.approveUrl}`,
    `Reject:      ${context.rejectUrl}`,
    "",
    "Note: Clicking either link opens a confirmation page. No repository changes are",
    "pushed until you explicitly confirm.",
  );

  return lines.join("\n");
}

function renderHtml(
  context: ApprovalEmailContext,
  diffPreview: string,
  refDetails: string | null,
): string {
  const metaRows: Array<{ label: string; value: string }> = [
    { label: "INCIDENT", value: context.incidentId },
    { label: "SERVICE", value: context.serviceName },
    { label: "REPO", value: context.repoName },
  ];

  if (refDetails) {
    metaRows.push({ label: "REF", value: refDetails });
  }
  if (context.severity) {
    metaRows.push({ label: "SEVERITY", value: context.severity });
  }
  if (context.confidence !== undefined) {
    metaRows.push({ label: "CONFIDENCE", value: formatConfidencePercent(context.confidence) });
  }
  metaRows.push({ label: "EXPIRES", value: context.expiresAt });

  const metaRowsHtml = metaRows
    .map(
      (row) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#71717a;font-size:12px;vertical-align:top;white-space:nowrap;">${escapeHtml(row.label)}</td><td style="padding:4px 0;color:#18181b;font-size:12px;word-break:break-word;">${escapeHtml(row.value)}</td></tr>`,
    )
    .join("");

  const escapedApproveUrl = escapeHtml(context.approveUrl);
  const escapedRejectUrl = escapeHtml(context.rejectUrl);

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(context.incidentTitle)}</title>`,
    "</head>",
    '<body style="margin:0;padding:24px 16px;background:#fafafa;color:#18181b;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,Liberation Mono,Courier New,monospace;line-height:1.55;">',
    '<div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;padding:24px;">',
    '<div style="font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:8px;">Juryrigg // Human Approval Required</div>',
    `<h1 style="margin:0 0 16px;font-size:18px;line-height:1.35;color:#09090b;font-weight:700;">${escapeHtml(context.incidentTitle)}</h1>`,
    '<table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7;padding:10px 0;margin-bottom:20px;">',
    metaRowsHtml,
    "</table>",
    '<div style="margin-bottom:18px;">',
    '<div style="font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:6px;">Incident Summary</div>',
    `<p style="margin:0;font-size:13px;color:#27272a;white-space:pre-wrap;">${escapeHtml(context.incidentSummary)}</p>`,
    "</div>",
    '<div style="margin-bottom:18px;">',
    '<div style="font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:6px;">Proposed Fix</div>',
    `<p style="margin:0;font-size:13px;color:#27272a;white-space:pre-wrap;">${escapeHtml(context.diagnosisSummary)}</p>`,
    "</div>",
    '<div style="margin-bottom:22px;">',
    '<div style="font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:6px;">Unified Diff Preview</div>',
    `<pre style="margin:0;padding:10px 0;background:#f4f4f5;border:1px solid #e4e4e7;overflow-x:auto;font-size:12px;line-height:1.45;"><code>${renderDiffHtmlLines(diffPreview)}</code></pre>`,
    "</div>",
    '<div style="margin-bottom:18px;">',
    `<a href="${escapedApproveUrl}" style="display:inline-block;padding:10px 18px;margin-right:10px;margin-bottom:8px;background:#09090b;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;border:1px solid #09090b;">Approve Fix</a>`,
    `<a href="${escapedRejectUrl}" style="display:inline-block;padding:10px 18px;margin-bottom:8px;background:#ffffff;color:#18181b;text-decoration:none;font-size:13px;font-weight:700;border:1px solid #a1a1aa;">Reject</a>`,
    "</div>",
    '<div style="border-top:1px solid #e4e4e7;padding-top:12px;font-size:11px;color:#71717a;">',
    '<p style="margin:0 0 8px;">Clicking either link opens a confirmation page. No changes are pushed to GitHub until you explicitly confirm.</p>',
    `<p style="margin:0 0 4px;word-break:break-all;">Approve URL: ${escapedApproveUrl}</p>`,
    `<p style="margin:0;word-break:break-all;">Reject URL: ${escapedRejectUrl}</p>`,
    "</div>",
    "</div>",
    "</body>",
    "</html>",
  ].join("\n");
}

/**
 * Builds both plain-text and HTML-escaped monospace approval email bodies
 * ready to be dispatched via `ApprovalEmailPort` (ADR-010).
 */
export function buildApprovalEmail(
  rawContext: ApprovalEmailContext,
  rawOptions: ApprovalEmailOptions,
): ApprovalEmailMessage {
  const context = approvalEmailContextSchema.parse(rawContext);
  const options = approvalEmailOptionsSchema.parse(rawOptions);

  const { preview: diffPreview } = truncateDiffPreview(context.unifiedDiff, {
    maxChars: options.maxDiffChars,
    maxLines: options.maxDiffLines,
  });

  const refDetails = formatRefDetails(context);
  const subject = buildSubject(context);
  const text = renderPlainText(context, diffPreview, refDetails);
  const html = renderHtml(context, diffPreview, refDetails);

  return approvalEmailMessageSchema.parse({
    from: options.from,
    to: options.to,
    subject,
    text,
    html,
  });
}
