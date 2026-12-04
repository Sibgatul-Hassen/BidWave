/** An error that is safe to show to the client. Anything else becomes a generic 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`);
export const forbidden = (message = 'You do not have permission to do that.') =>
  new AppError(403, 'FORBIDDEN', message);
export const unauthorized = (message = 'Please sign in to continue.') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const badRequest = (message: string) => new AppError(400, 'BAD_REQUEST', message);

/** Raised when the optimistic version check in the database fails. */
export class VersionConflictError extends Error {
  constructor(lotId: number) {
    super(`Lot ${lotId} was modified concurrently.`);
    this.name = 'VersionConflictError';
  }
}

/** Raised by the bounded executor when its queue is full (back-pressure). */
export class OverloadedError extends AppError {
  constructor() {
    super(503, 'OVERLOADED', 'The auction house is very busy right now. Please try that bid again.');
    this.name = 'OverloadedError';
  }
}
