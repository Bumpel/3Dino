import type { ApiErrorDetail, ErrorCode } from '@3dino/shared'

/** Ein erwarteter Fehler mit HTTP-Status und Code. Der zentrale Error-Handler macht daraus die JSON-Antwort. */
export class AppError extends Error {
  readonly statusCode: number
  readonly code: ErrorCode
  readonly details: ApiErrorDetail[] | undefined

  constructor(statusCode: number, code: ErrorCode, message: string, details?: ApiErrorDetail[]) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, code: ErrorCode = 'BAD_REQUEST', details?: ApiErrorDetail[]) {
    super(400, code, message, details)
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'Bitte melde dich an.') {
    super(401, 'UNAUTHENTICATED', message)
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Dafür hast du keine Berechtigung.') {
    super(403, 'FORBIDDEN', message)
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Nicht gefunden.') {
    super(404, 'NOT_FOUND', message)
  }
}

export class ConflictError extends AppError {
  constructor(code: ErrorCode, message: string) {
    super(409, code, message)
  }
}

export class UnsupportedFileError extends AppError {
  constructor(message: string) {
    super(400, 'UNSUPPORTED_FILE', message)
  }
}

export class FileTooLargeError extends AppError {
  constructor(maxBytes: number) {
    super(413, 'FILE_TOO_LARGE', `Die Datei ist größer als ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  }
}
