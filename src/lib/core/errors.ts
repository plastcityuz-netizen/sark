/**
 * Application error with an HTTP status and a stable machine-readable code.
 * Every validation / business-rule failure in the service layer is raised as
 * an AppError so the API layer can return a precise, user-facing message.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (message: string, code = 'BAD_REQUEST', details?: unknown) =>
  new AppError(code, message, 400, details);
export const notFound = (message = 'Yozuv topilmadi', code = 'NOT_FOUND') =>
  new AppError(code, message, 404);
export const conflict = (message: string, code = 'CONFLICT', details?: unknown) =>
  new AppError(code, message, 409, details);
export const forbidden = (message = 'Ruxsat etilmagan', code = 'FORBIDDEN') =>
  new AppError(code, message, 403);
export const unauthorized = (message = 'Avtorizatsiya talab qilinadi', code = 'UNAUTHORIZED') =>
  new AppError(code, message, 401);
export const unprocessable = (message: string, code = 'VALIDATION_ERROR', details?: unknown) =>
  new AppError(code, message, 422, details);
