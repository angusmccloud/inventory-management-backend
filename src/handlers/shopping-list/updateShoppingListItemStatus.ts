/**
 * Update Shopping List Item Status Handler
 * PATCH /families/{familyId}/shopping-list/{shoppingItemId}/status
 * Feature: 002-shopping-lists
 */

import { APIGatewayProxyHandler } from 'aws-lambda';
import { ShoppingListService } from '../../services/shoppingListService';
import { UpdateStatusSchema } from '../../types/shoppingList';
import { StoreModel } from '../../models/store';
import { 
  okResponse, 
  conflictResponse,
  handleError, 
  parseJsonBody,
  getPathParameter
} from '../../lib/response';
import { createLambdaLogger, logLambdaInvocation, logLambdaCompletion } from '../../lib/logger';
import { getUserContext, requireFamilyAccess, requireAdmin } from '../../lib/auth';
import { toShoppingListResponse } from '../../lib/shoppingListResponse';
import { handleWarmup, warmupResponse } from '../../lib/warmup.js';

/**
 * PATCH /families/{familyId}/shopping-list/{shoppingItemId}/status
 * Update shopping list item status (toggle purchased)
 */
export const handler: APIGatewayProxyHandler = async (event, context) => {
  // Handle warmup events - exit early to avoid unnecessary processing
  if (handleWarmup(event, context)) {
    return warmupResponse();
  }

  const startTime = Date.now();
  const logger = createLambdaLogger(context.awsRequestId);
  
  logLambdaInvocation('updateShoppingListItemStatus', event, context.awsRequestId);

  try {
    // Get authenticated user context
    const userContext = getUserContext(event, logger);
    const familyId = getPathParameter(event.pathParameters, 'familyId');
    const shoppingItemId = getPathParameter(event.pathParameters, 'shoppingItemId');

    // Ensure user can access this family
    await requireFamilyAccess(userContext, familyId);

    // Only admins can update shopping list status
    await requireAdmin(userContext, familyId);

    // Parse and validate request body
    const body = parseJsonBody(event.body);
    const validatedData = UpdateStatusSchema.parse(body);

    // Update status
    const result = await ShoppingListService.updateStatus(
      familyId,
      shoppingItemId,
      validatedData
    );

    if (!result.success && result.conflict) {
      // Optimistic locking conflict
      logger.warn('Optimistic locking conflict on status update', {
        shoppingItemId,
        familyId,
        expectedVersion: validatedData.version,
        currentVersion: result.conflict.currentItem.version,
      });

      // Denormalize storeName for conflict item as well
      let conflictStoreName: string | null = null;
      if (result.conflict.currentItem.storeId) {
        const store = await StoreModel.getById(familyId, result.conflict.currentItem.storeId);
        conflictStoreName = store?.name || null;
      }

      return conflictResponse({
        error: 'Conflict',
        message: result.conflict.message,
        currentItem: {
          ...result.conflict.currentItem,
          storeName: conflictStoreName,
        },
      });
    }

    logger.info('Updated shopping list item status', { 
      shoppingItemId,
      familyId,
      status: validatedData.status,
      version: result.item!.version,
      ttl: result.item!.ttl,
    });

    // Denormalize storeName for consistency with list endpoint
    let storeName: string | null = null;
    if (result.item!.storeId) {
      const store = await StoreModel.getById(familyId, result.item!.storeId);
      storeName = store?.name || null;
    }

    // Add inventoryNotes if item is linked to inventory
    let inventoryNotes: string | null = null;
    if (result.item!.itemId) {
      try {
        const { InventoryItemModel } = await import('../../models/inventory');
        const inventoryItem = await InventoryItemModel.getById(familyId, result.item!.itemId);
        inventoryNotes = inventoryItem?.notes || null;
      } catch (err) {
        logger.warn('Failed to fetch inventory notes for status update', { 
          itemId: result.item!.itemId, 
          error: err 
        });
      }
    }

    const enrichedItem = {
      ...result.item!,
      storeName,
      inventoryNotes,
    };

    logLambdaCompletion('updateShoppingListItemStatus', Date.now() - startTime, context.awsRequestId);

    return okResponse(toShoppingListResponse(enrichedItem));
  } catch (error) {
    logger.error('Failed to update shopping list item status', error as Error);
    return handleError(error);
  }
};

