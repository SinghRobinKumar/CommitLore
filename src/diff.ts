import type { ChangedFile, DiffPart } from './types';

export function parseNameStatus(raw: string): ChangedFile[] {
  const fields = raw.split('\0');
  const result: ChangedFile[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i++];
    if (!status) continue;
    const firstPath = fields[i++];
    if (firstPath === undefined) break;
    if (/^[RC]/.test(status)) {
      const newPath = fields[i++];
      if (newPath !== undefined) result.push({ status, path: newPath, oldPath: firstPath });
    } else {
      result.push({ status, path: firstPath });
    }
  }
  return result;
}

export function omissionReason(path: string): string | undefined {
  const name = path.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
  if (/^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|cargo\.lock|composer\.lock|gemfile\.lock|poetry\.lock|pipfile\.lock|uv\.lock|packages\.lock\.json|go\.sum|flake\.lock)$/.test(name)
    || /(?:^|\.)lock$/.test(name)) return 'lockfile';
  if (/\.min\.[^.]+$/.test(name) || /\.map$/.test(name)) return 'minified/generated file';
  return undefined;
}

/** Max-min allocation: small files release their unused share to larger files. */
export function allocateFairShares(lengths: readonly number[], budget: number): number[] {
  let remaining = Math.max(0, Math.floor(budget));
  const allocations = lengths.map(() => 0);
  let pending = lengths.map((length, index) => ({ length, index })).filter(item => item.length > 0);
  while (pending.length && remaining > 0) {
    const share = Math.floor(remaining / pending.length);
    if (share === 0) {
      for (const item of pending.slice(0, remaining)) allocations[item.index] = (allocations[item.index] ?? 0) + 1;
      break;
    }
    const next: typeof pending = [];
    for (const item of pending) {
      const amount = Math.min(item.length, share);
      allocations[item.index] = (allocations[item.index] ?? 0) + amount;
      remaining -= amount;
      if (item.length > amount) next.push({ length: item.length - amount, index: item.index });
    }
    pending = next;
  }
  return allocations;
}

function trimPrefix(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 0) return '';
  let prefix = text.slice(0, limit);
  const newline = prefix.lastIndexOf('\n');
  if (newline >= Math.floor(limit * 0.6)) prefix = prefix.slice(0, newline + 1);
  const lastCodeUnit = prefix.charCodeAt(prefix.length - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) prefix = prefix.slice(0, -1);
  return prefix;
}

export function trimPatch(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (!text.startsWith('diff --git ')) return trimPrefix(text, limit);
  const headers = [...text.matchAll(/^@@ .* @@[^\n]*(?:\n|$)/gm)];
  const first = headers[0]?.index;
  if (first === undefined || first > limit / 2) return trimPrefix(text, limit);
  const prefix = text.slice(0, first);
  const hunks = headers.map((match, index) => text.slice(match.index, headers[index + 1]?.index ?? text.length));
  const shares = allocateFairShares(hunks.map(hunk => hunk.length), limit - prefix.length);
  const excerpts = hunks.map((hunk, index) => {
    const share = shares[index] ?? 0;
    if (hunk.length <= share) return hunk;
    const lines = hunk.split('\n');
    const heading = (lines.shift() ?? '') + '\n';
    // Prefer actual edits over unchanged lines when an individual hunk is large.
    const edits = lines.filter(line => /^[+-]/.test(line)).join('\n');
    const marker = ' [hunk excerpt; other lines omitted]\n';
    if (heading.length + marker.length + 20 < share && edits) {
      return heading + trimPrefix(edits + '\n', share - heading.length - marker.length) + marker;
    }
    return trimPrefix(hunk, share);
  });
  return prefix + excerpts.join('');
}

export function prepareDiff(parts: readonly DiffPart[], budget: number): { diff: string; notes: string[] } {
  // Reserve the separators so the complete Diff section stays within budget.
  const active = parts.filter(part => !part.omittedReason && part.text.length > 0);
  const available = Math.max(0, budget - Math.max(0, active.length - 1) * 2);
  const shares = allocateFairShares(parts.map(part => part.omittedReason ? 0 : part.text.length), available);
  const notes: string[] = [];
  const included: string[] = [];
  parts.forEach((part, index) => {
    const label = JSON.stringify(part.path);
    if (part.omittedReason) {
      notes.push(`${label}: content omitted (${part.omittedReason}); file change is listed above.`);
      return;
    }
    const text = trimPatch(part.text, shares[index] ?? 0);
    if (!text) {
      notes.push(`${label}: content omitted (diff budget or no textual patch).`);
      return;
    }
    included.push(text);
    if (text.length < part.text.length) notes.push(`${label}: diff truncated; representative hunk excerpts are shown where possible.`);
    if (part.truncated) notes.push(`${label}: capture limit reached; later changes in this file may be omitted.`);
  });
  return { diff: included.join('\n\n'), notes };
}
