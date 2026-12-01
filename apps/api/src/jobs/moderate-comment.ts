import type { Repos } from '../repositories/index.js';

const BLOCKED_WORDS = new Set(['spam', 'scam', 'casino']);

export function containsBlockedWord(text: string): boolean {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/v)
    .some((word) => BLOCKED_WORDS.has(word));
}

export async function moderateComment(
  repos: Repos,
  { commentId }: { commentId: string }
): Promise<void> {
  const comment = await repos.comments.findById(commentId);
  if (comment === null) return;
  if (comment.hiddenAt !== null) return;
  if (!containsBlockedWord(comment.text)) return;
  await repos.comments.hide(commentId);
}
