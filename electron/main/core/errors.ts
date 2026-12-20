export type ErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "UNAUTHENTICATED"
  | "SESSION_LOCKED"
  | "MODULE_INACTIVE"
  | "LICENSE_READ_ONLY"
  | "LICENSE_INVALID"
  | "CONFLICT"
  | "BUSINESS_RULE"
  | "ACCOUNT_LOCKED"
  | "INVALID_CREDENTIALS"
  | "SETUP_DONE"
  | "UNAVAILABLE"
  | "INTERNAL";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "AppError";
  }
}

export function businessError(key: string, details?: Record<string, unknown>): AppError {
  return new AppError("BUSINESS_RULE", key, details);
}

export interface SerializedError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export function serializeError(error: unknown): SerializedError {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, details: error.details };
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/UNIQUE constraint failed/i.test(message)) {
    const column = /failed: [\w]+\.([\w]+)/.exec(message)?.[1];
    return { code: "CONFLICT", message: "error.duplicate", details: column ? { field: column } : undefined };
  }
  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return { code: "CONFLICT", message: "error.inUse" };
  }
  return { code: "INTERNAL", message: "error.internal" };
}
