export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: any
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function createErrorResponse(error: ApiError | Error) {
  if (error instanceof ApiError) {
    return {
      error: error.name,
      message: error.message,
      code: error.code,
      details: error.details
    };
  }

  return {
    error: 'InternalServerError',
    message: 'An unexpected error occurred',
    code: 'INTERNAL_SERVER_ERROR'
  };
}

export const ErrorCodes = {
  INVALID_REQUEST: 'INVALID_REQUEST',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  BALANCE_ERROR: 'BALANCE_ERROR'
} as const;
