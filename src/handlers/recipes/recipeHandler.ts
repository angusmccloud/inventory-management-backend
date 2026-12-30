/**
 * Recipe Handler
 * /families/{familyId}/recipes and /families/{familyId}/recipe-labels
 * Feature: 018-recipes
 */

import { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { ZodError } from 'zod';
import { getUserContext, UserContext } from '../../lib/auth';
import { createLambdaLogger, logLambdaCompletion, logLambdaInvocation } from '../../lib/logger';
import {
  badRequestResponse,
  conflictResponse,
  createdResponse,
  forbiddenResponse,
  getPathParameter,
  internalServerErrorResponse,
  noContentResponse,
  notFoundResponse,
  okResponse,
  serviceUnavailableResponse,
  tooManyRequestsResponse,
  unauthorizedResponse,
  validationErrorResponse,
} from '../../lib/response';
import { handleWarmup, warmupResponse } from '../../lib/warmup';
import { MemberModel } from '../../models/member';
import { RecipeChangedError } from '../../models/recipe';
import { RecipeLabelsChangedError } from '../../models/recipeLabel';
import { ImportLimitError } from '../../models/recipeImportUsage';
import { ImportUnavailableError, RecipeImportService } from '../../services/recipeImportService';
import {
  RecipeLabelNotFoundError,
  RecipeLabelRejectedError,
  RecipeLabelService,
} from '../../services/recipeLabelService';
import { RecipeNotFoundError, RecipeService } from '../../services/recipeService';
import { RecipeShoppingService } from '../../services/recipeShoppingService';
import {
  AddRecipeToShoppingSchema,
  CreateRecipeSchema,
  RecipeScaleSchema,
  UpdateRecipeSchema,
} from '../../types/recipe';
import { ImportRecipeSchema } from '../../types/recipeImport';
import { CreateRecipeLabelSchema, RenameRecipeLabelSchema } from '../../types/recipeLabel';

interface RouteRequest {
  event: APIGatewayProxyEvent;
  familyId: string;
  memberId: string;
}

interface Route {
  adminOnly: boolean;
  run: (request: RouteRequest) => Promise<APIGatewayProxyResult>;
}

class InvalidBodyError extends Error {}

const parseBody = (event: APIGatewayProxyEvent): unknown => {
  try {
    return JSON.parse(event.body ?? '');
  } catch {
    throw new InvalidBodyError();
  }
};

const recipeIdOf = (event: APIGatewayProxyEvent): string =>
  getPathParameter(event.pathParameters, 'recipeId');

const labelIdOf = (event: APIGatewayProxyEvent): string =>
  getPathParameter(event.pathParameters, 'labelId');

const COLLECTION = '/families/{familyId}/recipes';
const RECIPE = `${COLLECTION}/{recipeId}`;
const LABELS = '/families/{familyId}/recipe-labels';
const LABEL = `${LABELS}/{labelId}`;

const ROUTES: Record<string, Route> = {
  [`GET ${COLLECTION}`]: {
    adminOnly: false,
    run: async ({ familyId }) => okResponse({ recipes: await RecipeService.list(familyId) }),
  },
  [`POST ${COLLECTION}`]: {
    adminOnly: true,
    run: async ({ event, familyId, memberId }) => {
      const content = CreateRecipeSchema.parse(parseBody(event));
      return createdResponse(await RecipeService.create(familyId, memberId, content));
    },
  },
  [`POST ${COLLECTION}/import`]: {
    adminOnly: true,
    run: async ({ event, familyId, memberId }) => {
      const { text } = ImportRecipeSchema.parse(parseBody(event));
      return okResponse({ recipe: await RecipeImportService.import(familyId, memberId, text) });
    },
  },
  [`GET ${RECIPE}`]: {
    adminOnly: false,
    run: async ({ event, familyId }) =>
      okResponse(await RecipeService.get(familyId, recipeIdOf(event))),
  },
  [`PUT ${RECIPE}`]: {
    adminOnly: true,
    run: async ({ event, familyId, memberId }) => {
      const request = UpdateRecipeSchema.parse(parseBody(event));
      return okResponse(await RecipeService.update(familyId, recipeIdOf(event), memberId, request));
    },
  },
  [`DELETE ${RECIPE}`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      await RecipeService.delete(familyId, recipeIdOf(event));
      return noContentResponse();
    },
  },
  [`POST ${RECIPE}/share`]: {
    adminOnly: false,
    run: async ({ event, familyId, memberId }) =>
      okResponse({ shareId: await RecipeService.share(familyId, recipeIdOf(event), memberId) }),
  },
  [`DELETE ${RECIPE}/share`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      await RecipeService.stopSharing(familyId, recipeIdOf(event));
      return noContentResponse();
    },
  },
  [`GET ${RECIPE}/shopping`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      const scale = RecipeScaleSchema.parse(Number(event.queryStringParameters?.['scale'] ?? 1));
      return okResponse(await RecipeShoppingService.review(familyId, recipeIdOf(event), scale));
    },
  },
  [`POST ${RECIPE}/shopping`]: {
    adminOnly: true,
    run: async ({ event, familyId, memberId }) => {
      const request = AddRecipeToShoppingSchema.parse(parseBody(event));
      return okResponse(
        await RecipeShoppingService.add(familyId, recipeIdOf(event), memberId, request)
      );
    },
  },
  [`GET ${LABELS}`]: {
    adminOnly: false,
    run: async ({ familyId }) => okResponse(await RecipeLabelService.list(familyId)),
  },
  [`POST ${LABELS}`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      const { kind, name } = CreateRecipeLabelSchema.parse(parseBody(event));
      return createdResponse(await RecipeLabelService.create(familyId, kind, name));
    },
  },
  [`PUT ${LABEL}`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      const { name } = RenameRecipeLabelSchema.parse(parseBody(event));
      return okResponse(await RecipeLabelService.rename(familyId, labelIdOf(event), name));
    },
  },
  [`DELETE ${LABEL}`]: {
    adminOnly: true,
    run: async ({ event, familyId }) => {
      await RecipeLabelService.delete(familyId, labelIdOf(event));
      return noContentResponse();
    },
  },
};

/** Returns a 403 when the user may not use the route, or null when they may. */
const checkAccess = async (
  user: UserContext,
  familyId: string,
  adminOnly: boolean
): Promise<APIGatewayProxyResult | null> => {
  if (process.env['AWS_SAM_LOCAL'] === 'true') {
    return null;
  }

  const member = await MemberModel.getById(familyId, user.memberId);
  if (!member || member.status !== 'active') {
    return forbiddenResponse('Access denied to this family');
  }
  if (adminOnly && member.role !== 'admin') {
    return forbiddenResponse('Admin role required for this operation');
  }
  return null;
};

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<APIGatewayProxyResult> => {
  if (handleWarmup(event, context)) {
    return warmupResponse();
  }

  const startTime = Date.now();
  const logger = createLambdaLogger(context.awsRequestId);
  logLambdaInvocation('recipeHandler', event, context.awsRequestId);

  const route = ROUTES[`${event.httpMethod} ${event.resource}`];
  if (!route) {
    return notFoundResponse('Route');
  }

  let user: UserContext;
  try {
    user = getUserContext(event, logger);
  } catch {
    return unauthorizedResponse();
  }

  try {
    const familyId = getPathParameter(event.pathParameters, 'familyId');
    const denied = await checkAccess(user, familyId, route.adminOnly);
    if (denied) {
      return denied;
    }

    const response = await route.run({ event, familyId, memberId: user.memberId });
    logLambdaCompletion('recipeHandler', Date.now() - startTime, context.awsRequestId);
    return response;
  } catch (error) {
    if (error instanceof ZodError) {
      return validationErrorResponse(error);
    }
    if (error instanceof InvalidBodyError) {
      return badRequestResponse('Invalid request body');
    }
    if (error instanceof RecipeNotFoundError) {
      return notFoundResponse('Recipe');
    }
    if (error instanceof RecipeLabelNotFoundError) {
      return notFoundResponse('Category or tag');
    }
    if (error instanceof RecipeLabelRejectedError) {
      return conflictResponse(error.message);
    }
    if (error instanceof RecipeLabelsChangedError) {
      return conflictResponse('Someone else is changing these too. Please try again.');
    }
    if (error instanceof RecipeChangedError) {
      return conflictResponse('This recipe was changed by someone else. Reload it and try again.');
    }
    if (error instanceof ImportLimitError) {
      return tooManyRequestsResponse("You've reached today's limit for importing recipes.", {
        resetsAt: error.resetsAt,
      });
    }
    if (error instanceof ImportUnavailableError) {
      logger.error('Recipe import failed', error.cause as Error);
      return serviceUnavailableResponse(
        "We couldn't read the recipe just now. Try again, or type it in below."
      );
    }
    logger.error('Recipe request failed', error as Error);
    return internalServerErrorResponse('Something went wrong. Please try again.');
  }
};
