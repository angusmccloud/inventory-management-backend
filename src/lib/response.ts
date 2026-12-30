/**
 * API Response Helpers - Family Inventory Management System
 * 
 * Standardized response formats for API Gateway Lambda proxy integration.
 * Includes CORS headers, proper status codes, and error formatting.
 */

import { APIGatewayProxyResult } from 'aws-lambda';
import { ZodError } from 'zod';
import { logger } from './logger';

/**
 * Standard API error response structure
 */
export interface ErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * Standard API success response structure
 */
export interface SuccessResponse<T = unknown> {
  data: T;
  message?: string;
}

/**
 * CORS headers for API responses
 */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Content-Type': 'application/json',
};

/**
 * Security headers (T078)
 */
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'self'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * Create a standardized API Gateway response
 */
const createResponse = (
  statusCode: number,
  body: unknown,
  additionalHeaders: Record<string, string> = {}
): APIGatewayProxyResult => {
  return {
    statusCode,
    headers: {
      ...corsHeaders,
      ...securityHeaders,
      ...additionalHeaders,
    },
    body: JSON.stringify(body),
  };
};

/**
 * Generic success response with status code
 */
export const successResponse = <T>(
  statusCodeOrData: number | T,
  dataOrMessage?: T | string,
  message?: string
): APIGatewayProxyResult => {
  // Overload 1: successResponse(data) - for backward compatibility
  if (typeof statusCodeOrData !== 'number') {
    const body: SuccessResponse<T> = {
      data: statusCodeOrData,
    };
    return createResponse(200, body);
  }

  // Overload 2: successResponse(statusCode, data, message?)
  const statusCode = statusCodeOrData as number;
  const data = dataOrMessage as T;

  // Handle 204 No Content separately
  if (statusCode === 204) {
    return {
      statusCode: 204,
      headers: corsHeaders,
      body: '',
    };
  }

  const body: SuccessResponse<T> = {
    data,
    ...(message && { message }),
  };
  
  return createResponse(statusCode, body);
};

/**
 * Generic error response
 */
export const errorResponse = (
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
  additionalData?: Record<string, unknown>
): APIGatewayProxyResult => {
  const body: Record<string, any> = {
    error: code,
    message,
  };
  
  if (details) {
    body['details'] = details;
  }
  
  if (additionalData) {
    Object.assign(body, additionalData);
  }

  return createResponse(statusCode, body);
};

/**
 * OK response with 200 status (alias for successResponse)
 */
export const okResponse = <T>(
  data: T,
  message?: string
): APIGatewayProxyResult => {
  return successResponse(data, message);
};

/**
 * Created response with 201 status
 */
export const createdResponse = <T>(
  data: T,
  message?: string
): APIGatewayProxyResult => {
  const body: SuccessResponse<T> = {
    data,
    message: message || 'Resource created successfully',
  };
  
  return createResponse(201, body);
};

/**
 * No content response with 204 status
 */
export const noContentResponse = (): APIGatewayProxyResult => {
  return {
    statusCode: 204,
    headers: corsHeaders,
    body: '',
  };
};

/**
 * Bad request error response with 400 status
 */
export const badRequestResponse = (
  message: string,
  details?: unknown
): APIGatewayProxyResult => {
  const body: ErrorResponse = {
    error: {
      code: 'BAD_REQUEST',
      message,
      details: details,
    },
  };
  
  try {
    logger?.warn('Bad request', { message, details });
  } catch {
    // Logger not available in test environment
  }
  return createResponse(400, body);
};

/**
 * Unauthorized error response with 401 status
 */
export const unauthorizedResponse = (
  message: string = 'Authentication required'
): APIGatewayProxyResult => {
  const body: ErrorResponse = {
    error: {
      code: 'UNAUTHORIZED',
      message,
    },
  };
  
  return createResponse(401, body);
};

/**
 * Forbidden error response with 403 status
 */
export const forbiddenResponse = (
  message: string = 'Access denied'
): APIGatewayProxyResult => {
  const body: ErrorResponse = {
    error: {
      code: 'FORBIDDEN',
      message,
    },
  };
  
  return createResponse(403, body);
};

/**
 * Not found error response with 404 status
 */
export const notFoundResponse = (
  resource: string = 'Resource'
): APIGatewayProxyResult => {
  const body: ErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: `${resource} not found`,
    },
  };
  
  return createResponse(404, body);
};

/**
 * Conflict error response with 409 status
 */
export const conflictResponse = (
  messageOrBody: string | Record<string, any>,
  details?: unknown
): APIGatewayProxyResult => {
  // If messageOrBody is an object, use it directly as the response body
  if (typeof messageOrBody === 'object') {
    return createResponse(409, messageOrBody);
  }
  
  // Otherwise, create standard error response
  const body: ErrorResponse = {
    error: {
      code: 'CONFLICT',
      message: messageOrBody,
      details: details,
    },
  };
  
  return createResponse(409, body);
};

/**
 * Too many requests error response with 429 status
 */
export const tooManyRequestsResponse = (
  message: string,
  details?: unknown
): APIGatewayProxyResult => {
  const body: ErrorResponse = { error: { code: 'TOO_MANY_REQUESTS', message, details } };
  return createResponse(429, body);
};

/**
 * Service unavailable error response with 503 status
 */
export const serviceUnavailableResponse = (message: string): APIGatewayProxyResult => {
  const body: ErrorResponse = { error: { code: 'SERVICE_UNAVAILABLE', message } };
  return createResponse(503, body);
};

/**
 * Internal server error response with 500 status
 */
export const internalServerErrorResponse = (
  message: string = 'An internal error occurred',
  error?: Error
): APIGatewayProxyResult => {
  const body: ErrorResponse = {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message,
    },
  };
  
  if (error) {
    try {
      logger?.error('Internal server error', error);
    } catch {
      // Logger not available in test environment
    }
  }
  
  return createResponse(500, body);
};

/**
 * Validation error response for Zod errors
 */
export const validationErrorResponse = (
  zodError: ZodError
): APIGatewayProxyResult => {
  const formattedErrors = zodError.errors.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));
  
  const body: ErrorResponse = {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: formattedErrors,
    },
  };
  
  try {
    logger?.warn('Validation error', { errors: formattedErrors });
  } catch {
    // Logger not available in test environment
  }
  return createResponse(400, body);
};

/**
 * Handle errors and return appropriate response
 */
export const handleError = (error: unknown): APIGatewayProxyResult => {
  // Zod validation errors
  if (error instanceof ZodError) {
    return validationErrorResponse(error);
  }
  
  // Custom error classes from reference-data module
  // Check if error has statusCode property (our custom errors)
  if (error && typeof error === 'object' && 'statusCode' in error && 'toJSON' in error) {
    const customError = error as { statusCode: number; toJSON: () => Record<string, unknown> };
    return createResponse(customError.statusCode, {
      error: customError.toJSON(),
    });
  }
  
  // Standard JavaScript errors
  if (error instanceof Error) {
    // Check for specific error types
    if (error.message.includes('not found') || error.message.includes('NOT_FOUND')) {
      return notFoundResponse();
    }
    
    if (error.message.includes('already exists') || error.message.includes('DUPLICATE')) {
      return conflictResponse(error.message);
    }
    
    if (error.message.includes('unauthorized') || error.message.includes('not authenticated')) {
      return unauthorizedResponse(error.message);
    }
    
    if (error.message.includes('FORBIDDEN') || error.message.includes('forbidden') || error.message.includes('not authorized')) {
      return forbiddenResponse(error.message);
    }
    
    if (error.message.includes('VERSION_CONFLICT') || error.message.includes('REFERENCE_EXISTS')) {
      return conflictResponse(error.message);
    }
    
    // Default to internal server error
    return internalServerErrorResponse(error.message, error);
  }
  
  // Unknown error type
  try {
    logger?.error('Unknown error type', new Error(String(error)));
  } catch {
    // Logger not available in test environment
  }
  return internalServerErrorResponse('An unexpected error occurred');
};

/**
 * Parse JSON body from API Gateway event
 */
export const parseJsonBody = <T>(body: string | null): T => {
  if (!body) {
    throw new Error('Request body is required');
  }
  
  try {
    return JSON.parse(body) as T;
  } catch (error) {
    throw new Error('Invalid JSON in request body');
  }
};

/**
 * Extract path parameter from API Gateway event
 */
export const getPathParameter = (
  pathParameters: Record<string, string | undefined> | null,
  paramName: string
): string => {
  if (!pathParameters || !pathParameters[paramName]) {
    throw new Error(`Missing required path parameter: ${paramName}`);
  }
  
  return pathParameters[paramName]!;
};

/**
 * Extract query parameter from API Gateway event
 */
export const getQueryParameter = (
  queryStringParameters: Record<string, string | undefined> | null,
  paramName: string,
  defaultValue?: string
): string | undefined => {
  if (!queryStringParameters) {
    return defaultValue;
  }
  
  return queryStringParameters[paramName] || defaultValue;
};
