/**
 * Public Recipe Handler
 * GET /r/{shareId} - no sign-in required
 * Feature: 018-recipes
 */

import { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { createLambdaLogger } from '../../lib/logger';
import { internalServerErrorResponse, notFoundResponse, okResponse } from '../../lib/response';
import { handleWarmup, warmupResponse } from '../../lib/warmup';
import { RecipeService } from '../../services/recipeService';

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<APIGatewayProxyResult> => {
  if (handleWarmup(event, context)) {
    return warmupResponse();
  }

  try {
    const recipe = await RecipeService.getShared(event.pathParameters?.['shareId'] ?? '');
    return recipe ? okResponse(recipe) : notFoundResponse('Recipe');
  } catch (error) {
    createLambdaLogger(context.awsRequestId).error('Failed to load shared recipe', error as Error);
    return internalServerErrorResponse('Something went wrong. Please try again.');
  }
};
