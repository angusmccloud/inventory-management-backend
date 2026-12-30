/**
 * RecipeShoppingService
 * Turns a recipe's ingredients into shopping list entries
 * Feature: 018-recipes
 */

import { logger } from '../lib/logger';
import {
  addAmounts,
  combineAmounts,
  looksLikeSameItem,
  normalizeName,
  toShoppingAmount,
} from '../lib/measure';
import { InventoryItemModel } from '../models/inventory';
import { RecipeChangedError } from '../models/recipe';
import { ShoppingListModel } from '../models/shoppingList';
import {
  AddRecipeToShoppingRequest,
  Recipe,
  ShoppingAmount,
  ShoppingResult,
  ShoppingReview,
} from '../types/recipe';
import { InventoryItem } from '../types/entities';
import { ShoppingListItem, ShoppingListRecipeRef } from '../types/shoppingList';
import { RecipeService } from './recipeService';

const MAX_ATTEMPTS = 3;
const REQUESTS_REMEMBERED = 10;
const MAX_ITEM_NAME = 100;
const PARALLEL_ROWS = 10;

interface IngredientRow {
  key: string;
  name: string;
  amounts: ShoppingAmount[];
}

interface AddContext {
  familyId: string;
  memberId: string;
  requestId: string;
  recipe: ShoppingListRecipeRef;
  inventory: InventoryItem[];
}

/** One row per ingredient name, with repeats across groups combined. */
export const buildRows = (recipe: Recipe, scale: number): IngredientRow[] => {
  const rows = new Map<string, IngredientRow>();
  for (const ingredient of recipe.ingredients) {
    const key = normalizeName(ingredient.name) || ingredient.name;
    const row = rows.get(key) ?? { key, name: ingredient.name, amounts: [] };
    row.amounts = combineAmounts([
      ...row.amounts,
      ...ingredient.amounts.map((amount) => toShoppingAmount(amount, scale)),
    ]);
    rows.set(key, row);
  }
  return [...rows.values()];
};

/** The shopping list cuts long names, so compare names the way they are stored. */
const matchesName = (item: ShoppingListItem, row: IngredientRow): boolean =>
  normalizeName(item.name) === normalizeName(row.name.slice(0, MAX_ITEM_NAME));

const amountOf = (item: ShoppingListItem): ShoppingAmount | null =>
  item.quantity === null ? null : { quantity: item.quantity, unit: item.unit };

const withRecipe = (item: ShoppingListItem, recipe: ShoppingListRecipeRef) => [
  ...(item.recipes ?? []).filter((existing) => existing.recipeId !== recipe.recipeId),
  recipe,
];

const isVersionConflict = (error: unknown): boolean =>
  error instanceof Error && error.message === 'OPTIMISTIC_LOCK_CONFLICT';

export class RecipeShoppingService {
  static async review(familyId: string, recipeId: string, scale: number): Promise<ShoppingReview> {
    const [recipe, pending, inventory] = await Promise.all([
      RecipeService.get(familyId, recipeId),
      ShoppingListModel.listPendingConsistent(familyId),
      InventoryItemModel.listByFamily(familyId),
    ]);
    const inStock = inventory.filter((item) => item.quantity > 0);

    return {
      recipeVersion: recipe.version,
      rows: buildRows(recipe, scale).map((row) => {
        const matches = pending.filter((item) => matchesName(item, row));
        return {
          ...row,
          onList:
            matches.length > 0
              ? {
                  amounts: combineAmounts(
                    matches.map(amountOf).filter((amount) => amount !== null)
                  ),
                }
              : null,
          inInventory: inStock.some((item) => looksLikeSameItem(item.name, row.name)),
        };
      }),
    };
  }

  static async add(
    familyId: string,
    recipeId: string,
    memberId: string,
    request: AddRecipeToShoppingRequest
  ): Promise<ShoppingResult> {
    const recipe = await RecipeService.get(familyId, recipeId);
    if (recipe.version !== request.recipeVersion) {
      throw new RecipeChangedError();
    }

    const chosen = new Set(request.keys);
    const rows = buildRows(recipe, request.scale).filter((row) => chosen.has(row.key));
    const known = new Set(rows.map((row) => row.key));
    const result: ShoppingResult = {
      added: [],
      failed: request.keys.filter((key) => !known.has(key)),
    };

    const context: AddContext = {
      familyId,
      memberId,
      requestId: request.requestId,
      recipe: { recipeId, title: recipe.title },
      inventory: await InventoryItemModel.listByFamily(familyId),
    };

    const pending = await ShoppingListModel.listPendingConsistent(familyId);
    for (let start = 0; start < rows.length; start += PARALLEL_ROWS) {
      const batch = rows.slice(start, start + PARALLEL_ROWS);
      // Rows have different names, so they never touch the same shopping list entry
      const outcomes = await Promise.allSettled(
        batch.map((row) => this.addRow(context, row, pending))
      );
      outcomes.forEach((outcome, index) => {
        const key = (batch[index] as IngredientRow).key;
        if (outcome.status === 'fulfilled') {
          result.added.push(key);
        } else {
          result.failed.push(key);
          logger.error(
            'Failed to add recipe ingredient to shopping list',
            outcome.reason as Error,
            {
              familyId,
              recipeId,
            }
          );
        }
      });
    }

    logger.info('Added recipe to shopping list', {
      familyId,
      recipeId,
      added: result.added.length,
      failed: result.failed.length,
    });
    return result;
  }

  private static async addRow(
    context: AddContext,
    row: IngredientRow,
    pending: ShoppingListItem[]
  ): Promise<void> {
    let entries = pending.filter((item) => matchesName(item, row));

    // An ingredient with no amount still needs one entry
    const amounts: (ShoppingAmount | null)[] = row.amounts.length > 0 ? row.amounts : [null];
    for (const [index, amount] of amounts.entries()) {
      const requestKey = `${context.requestId}:${index}`;
      for (let attempt = 1; ; attempt += 1) {
        try {
          const saved = await this.addAmount(context, row, amount, requestKey, entries);
          entries = [
            ...entries.filter((item) => item.shoppingItemId !== saved.shoppingItemId),
            saved,
          ];
          break;
        } catch (error) {
          if (!isVersionConflict(error) || attempt === MAX_ATTEMPTS) {
            throw error;
          }
          const latest = await ShoppingListModel.listPendingConsistent(context.familyId);
          entries = latest.filter((item) => matchesName(item, row));
        }
      }
    }
  }

  private static async addAmount(
    context: AddContext,
    row: IngredientRow,
    amount: ShoppingAmount | null,
    requestKey: string,
    entries: ShoppingListItem[]
  ): Promise<ShoppingListItem> {
    const applied = entries.find((item) => item.appliedRequests?.includes(requestKey));
    if (applied) {
      return applied;
    }

    const target = this.findTarget(entries, amount);
    if (!target) {
      return this.createEntry(context, row, amount, requestKey);
    }

    return ShoppingListModel.update(
      context.familyId,
      target.item.shoppingItemId,
      target.item.version,
      {
        ...(target.total && { quantity: target.total.quantity, unit: target.total.unit }),
        recipes: withRecipe(target.item, context.recipe),
        appliedRequests: [...(target.item.appliedRequests ?? []), requestKey].slice(
          -REQUESTS_REMEMBERED
        ),
      }
    );
  }

  /** The entry to increase, and its new total. Null when a new entry is needed. */
  private static findTarget(
    entries: ShoppingListItem[],
    amount: ShoppingAmount | null
  ): { item: ShoppingListItem; total: ShoppingAmount | null } | null {
    if (!amount) {
      return entries[0] ? { item: entries[0], total: null } : null;
    }

    for (const item of entries) {
      const current = amountOf(item);
      const total = current && addAmounts(current, amount);
      if (total) {
        return { item, total };
      }
    }

    // "Eggs" with no amount becomes "2 eggs"
    const withoutAmount = entries.find((item) => item.quantity === null);
    return withoutAmount ? { item: withoutAmount, total: amount } : null;
  }

  private static createEntry(
    context: AddContext,
    row: IngredientRow,
    amount: ShoppingAmount | null,
    requestKey: string
  ): Promise<ShoppingListItem> {
    const name = normalizeName(row.name);
    const sameItem = context.inventory.find((item) => normalizeName(item.name) === name);

    return ShoppingListModel.create(context.familyId, context.memberId, {
      name: row.name.slice(0, MAX_ITEM_NAME).trim(),
      quantity: amount?.quantity ?? null,
      unit: amount?.unit ?? null,
      storeId: sameItem?.preferredStoreId ?? null,
      force: false,
      recipes: [context.recipe],
      appliedRequests: [requestKey],
    });
  }
}
