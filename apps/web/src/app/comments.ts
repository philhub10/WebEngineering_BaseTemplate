import { apiUrl, withCookie } from './api';
import { toApiError } from './problem';

export interface Comment {
  id: string;
  bearId: string;
  authorId: string | null;
  author: string;
  text: string;
  createdAt: string;
  reportCount: number;
  hiddenAt: string | null;
}

export interface CommentPage {
  items: Comment[];
  nextCursor: string | null;
  // The last change included in this list; the stream starts after it.
  eventSeq: number;
}

export interface CommentStreamHandlers {
  created: (comment: Comment) => void;
  deleted: (id: string) => void;
}

const REOPEN_MS = 3000;

// What the comment form sends to the API.
export interface NewComment {
  author: string;
  text: string;
}

export async function loadComments(
  bearId: string,
  cursor: string | null,
  signal?: AbortSignal
): Promise<CommentPage> {
  const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const res = await fetch(
    apiUrl(`/api/bears/${encodeURIComponent(bearId)}/comments${query}`),
    { signal }
  );
  if (!res.ok) {
    throw await toApiError(res);
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the API validated the data with zod.
  return (await res.json()) as CommentPage;
}

const POST_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1000;
const SERVER_ERROR = 500;
const FIRST_ATTEMPT = 1;

async function sleep(ms: number): Promise<void> {
  // eslint-disable-next-line promise/avoid-new -- the browser has no promise-based timer
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// Retries network errors and 5xx (e.g. 502 from the proxy); 4xx is final.
async function sendWithRetries(
  send: () => Promise<Response>,
  attempt = FIRST_ATTEMPT
): Promise<Response> {
  const last = attempt >= POST_ATTEMPTS;
  try {
    const res = await send();
    if (res.status < SERVER_ERROR || last) return res;
  } catch (error) {
    if (last) throw error;
  }
  await sleep(RETRY_DELAY_MS * attempt);
  return await sendWithRetries(send, attempt + FIRST_ATTEMPT);
}

// One Idempotency-Key per submit (the user's intent), reused by every retry:
// a POST whose answer got lost is retried without creating the comment twice.
export async function createComment(
  bearId: string,
  newComment: NewComment
): Promise<Comment> {
  const key = crypto.randomUUID();
  const res = await sendWithRetries(
    async () =>
      await fetch(apiUrl(`/api/bears/${encodeURIComponent(bearId)}/comments`), {
        ...withCookie,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify(newComment),
      })
  );
  if (!res.ok) {
    throw await toApiError(res);
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the API validated the data with zod.
  return (await res.json()) as Comment;
}

export async function deleteComment(id: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/comments/${encodeURIComponent(id)}`), {
    ...withCookie,
    method: 'DELETE',
  });
  if (!res.ok) {
    throw await toApiError(res);
  }
}

export async function reportComment(id: string): Promise<Comment> {
  const res = await fetch(
    apiUrl(`/api/comments/${encodeURIComponent(id)}/report`),
    { ...withCookie, method: 'POST' }
  );
  if (!res.ok) {
    throw await toApiError(res);
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the API validated the data with zod.
  return (await res.json()) as Comment;
}

// Live comments of one bear (SSE). Returns the function that closes it.
export function openCommentStream(
  bearId: string,
  after: number,
  handlers: CommentStreamHandlers
): () => void {
  let lastSeq = after;
  let source: EventSource | null = null;
  let reopenTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const listen = (
    target: EventSource,
    type: string,
    handle: (data: unknown) => void
  ): void => {
    target.addEventListener(type, (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') return;
      lastSeq = Number(event.lastEventId);
      handle(JSON.parse(event.data));
    });
  };

  const open = (): void => {
    // The browser's own retries send Last-Event-ID; a reopen uses ?after=.
    const target = new EventSource(
      apiUrl(
        `/api/bears/${encodeURIComponent(bearId)}/comments/stream?after=${lastSeq}`
      )
    );
    listen(target, 'comment.created', (data) => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the API validated the data with zod.
      handlers.created(data as Comment);
    });
    listen(target, 'comment.deleted', (data) => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the API validated the data with zod.
      handlers.deleted((data as { id: string }).id);
    });
    target.addEventListener('error', () => {
      if (closed || target.readyState !== EventSource.CLOSED) return;
      reopenTimer = setTimeout(open, REOPEN_MS);
    });
    source = target;
  };

  open();
  return () => {
    closed = true;
    if (reopenTimer !== null) clearTimeout(reopenTimer);
    source?.close();
  };
}
