/** An error that is safe to show to a (nontechnical) user. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    /** One short sentence. */
    readonly userMessage: string,
    readonly status: number = 400,
    options?: { cause?: unknown },
  ) {
    super(`${code}: ${userMessage}`, options)
    this.name = 'AppError'
  }
}

export function notFound(what: string): AppError {
  return new AppError('not_found', /[\u3041-\u3093\u30a1-\u30f3\u4e00-\u9fa5]/u.test(what) ? 'The requested item could not be found.' : `Could not find ${what}.`, 404)
}

export function toErrorBody(err: unknown): {
  status: number
  body: { error: { code: string; message: string } }
} {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: { error: { code: err.code, message: err.userMessage } },
    }
  }
  return {
    status: 500,
    body: {
      error: {
        code: 'internal',
        message: 'Something went wrong. Please try again shortly.',
      },
    },
  }
}

/** Short sentence for a job failure. */
export function userMessageOf(err: unknown): string {
  if (err instanceof AppError) return err.userMessage
  const raw = err instanceof Error ? err.message : String(err)
  return raw.length > 140 ? `${raw.slice(0, 140)}…` : raw
}

/**
 * The machine readable reason behind `userMessageOf`. The screens branch on it
 * — 「Cancelled.」 (`cancelled`) is not a failure the user should retry
 * blindly — and it is what a support question can be answered from.
 */
export function errorCodeOf(err: unknown): string {
  return err instanceof AppError ? err.code : 'internal'
}

const CANCELLED_MESSAGE = 'Cancelled.'

export function cancelled(): AppError {
  return new AppError('cancelled', CANCELLED_MESSAGE, 499)
}

/** Stops a job between two units of work once the user has asked it to stop. */
export function stopIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled()
}
