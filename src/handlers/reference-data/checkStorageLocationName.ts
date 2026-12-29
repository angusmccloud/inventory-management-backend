/**
 * POST /families/{familyId}/locations/check-name
 * Check whether a storage location name is available (case-insensitive)
 * Feature: 005-reference-data
 */

import { APIGatewayProxyHandler } from 'aws-lambda';
import { okResponse, handleError, getPathParameter, parseJsonBody } from '../../lib/response.js';
import { createLambdaLogger, logLambdaInvocation, logLambdaCompletion } from '../../lib/logger.js';
import { getUserContext, requireFamilyAccess } from '../../lib/auth.js';
import { checkStorageLocationName } from '../../lib/reference-data/storage-location.service.js';
import { CheckNameRequestSchema } from '../../lib/reference-data/schemas';
import { handleWarmup, warmupResponse } from '../../lib/warmup.js';

export const handler: APIGatewayProxyHandler = async (event, context) => {
  // Handle warmup events - exit early to avoid unnecessary processing
  if (handleWarmup(event, context)) {
    return warmupResponse();
  }

  const startTime = Date.now();
  const logger = createLambdaLogger(context.awsRequestId);

  logLambdaInvocation('checkStorageLocationName', event, context.awsRequestId);

  try {
    // Get authenticated user context
    const userContext = getUserContext(event, logger);
    const familyId = getPathParameter(event.pathParameters, 'familyId');

    // Ensure user can only access their own family
    await requireFamilyAccess(userContext, familyId);

    // Parse and validate request body
    const body = parseJsonBody(event.body);
    const validatedData = CheckNameRequestSchema.parse(body);

    // Name checks are available to all family members, not just admins
    const result = await checkStorageLocationName(familyId, validatedData.name);

    logger.info('Storage location name availability checked', {
      familyId,
      available: result.available,
    });

    logLambdaCompletion('checkStorageLocationName', Date.now() - startTime, context.awsRequestId);

    return okResponse(result);
  } catch (error) {
    logger.error('Failed to check storage location name', error as Error);
    return handleError(error);
  }
};
