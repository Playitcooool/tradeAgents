export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  retryable?: (error: unknown) => boolean;
}

export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message = `HTTP ${status} from ${url}`,
  ) {
    super(message);
    this.name = "HttpStatusError";
  }
}

function defaultRetryable(error: unknown): boolean {
  if (error instanceof HttpStatusError) {
    return error.status === 429 || error.status >= 500;
  }
  return (
    error instanceof TypeError ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 4_000;
  const retryable = options.retryable ?? defaultRetryable;
  let lastError: unknown;
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === attempts || !retryable(error)) {
        throw error;
      }
      const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitter = Math.floor(Math.random() * Math.max(1, exponential / 4));
      await delay(exponential + jitter, options.signal);
    }
  }
  throw lastError;
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<T> {
  return withRetry(async () => {
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new HttpStatusError(response.status, url);
    }
    return (await response.json()) as T;
  }, options);
}

export async function fetchText(
  url: string,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<string> {
  return withRetry(async () => {
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new HttpStatusError(response.status, url);
    }
    return await response.text();
  }, options);
}
