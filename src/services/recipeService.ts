/**
 * RecipeService
 * Business logic for recipes and sharing
 * Feature: 018-recipes
 */

import { RecipeChangedError, RecipeModel } from '../models/recipe';
import { generateShareId, isValidShareId } from '../lib/shareId';
import { RecipeLabelService } from './recipeLabelService';
import {
  PublicRecipe,
  Recipe,
  RecipeContent,
  RecipeSummary,
  UpdateRecipeRequest,
} from '../types/recipe';

const SHARE_ATTEMPTS = 3;

export class RecipeNotFoundError extends Error {
  constructor() {
    super('Recipe not found');
    this.name = 'RecipeNotFoundError';
  }
}

export class RecipeService {
  static async list(familyId: string): Promise<RecipeSummary[]> {
    const recipes = await RecipeModel.listSummaries(familyId);
    return recipes.sort((a, b) => a.title.localeCompare(b.title));
  }

  static async get(familyId: string, recipeId: string): Promise<Recipe> {
    const recipe = await RecipeModel.getById(familyId, recipeId);
    if (!recipe) {
      throw new RecipeNotFoundError();
    }
    return recipe;
  }

  static async create(familyId: string, memberId: string, content: RecipeContent): Promise<Recipe> {
    const known = await RecipeLabelService.keepKnown(familyId, content);
    return RecipeModel.create(familyId, memberId, known);
  }

  static async update(
    familyId: string,
    recipeId: string,
    memberId: string,
    request: UpdateRecipeRequest
  ): Promise<Recipe> {
    await this.get(familyId, recipeId);
    const { version, ...content } = request;
    const known = await RecipeLabelService.keepKnown(familyId, content);
    return RecipeModel.update(familyId, recipeId, memberId, version, known);
  }

  static async delete(familyId: string, recipeId: string): Promise<void> {
    await this.withLatest(familyId, recipeId, (recipe) => RecipeModel.delete(recipe));
  }

  /** Returns the recipe's link id, creating one if it is not shared yet. */
  static share(familyId: string, recipeId: string, memberId: string): Promise<string> {
    return this.withLatest(familyId, recipeId, async (recipe) => {
      if (recipe.shareId) {
        return recipe.shareId;
      }
      const shareId = generateShareId();
      await RecipeModel.addShare(recipe, shareId, memberId);
      return shareId;
    });
  }

  static async stopSharing(familyId: string, recipeId: string): Promise<void> {
    await this.withLatest(familyId, recipeId, async (recipe) => {
      if (recipe.shareId) {
        await RecipeModel.removeShare(recipe);
      }
    });
  }

  static async getShared(shareId: string): Promise<PublicRecipe | null> {
    if (!isValidShareId(shareId)) {
      return null;
    }
    const share = await RecipeModel.getShare(shareId);
    if (!share) {
      return null;
    }
    const recipe = await RecipeModel.getById(share.familyId, share.recipeId);
    if (!recipe || recipe.shareId !== shareId) {
      return null;
    }

    // Listed one by one so that a new recipe field never becomes public by accident
    return {
      title: recipe.title,
      description: recipe.description,
      servings: recipe.servings,
      ingredients: recipe.ingredients,
      steps: recipe.steps,
    };
  }

  /** Runs an action, reading the recipe again if someone changed its sharing meanwhile. */
  private static async withLatest<T>(
    familyId: string,
    recipeId: string,
    action: (recipe: Recipe) => Promise<T>
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const recipe = await this.get(familyId, recipeId);
      try {
        return await action(recipe);
      } catch (error) {
        if (!(error instanceof RecipeChangedError) || attempt === SHARE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
