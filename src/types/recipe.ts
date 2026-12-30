/**
 * Recipe Type Definitions and Schemas
 * Feature: 018-recipes
 */

import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

const quantity = z.number().finite().positive().max(100000);

export const RecipeAmountSchema = z
  .object({
    quantity,
    quantityMax: quantity.nullish().transform((value) => value ?? null),
    unit: optionalText(50),
  })
  .refine((amount) => amount.quantityMax === null || amount.quantityMax > amount.quantity, {
    message: 'The upper end of a range must be larger than the lower end',
    path: ['quantityMax'],
  });

export const RecipeIngredientSchema = z.object({
  name: z.string().trim().min(1).max(200),
  amounts: z.array(RecipeAmountSchema).max(3).default([]),
  note: optionalText(300),
  group: optionalText(100),
});

export const RecipeStepSchema = z.object({
  heading: optionalText(150),
  text: z.string().trim().min(1).max(3000),
});

export const CreateRecipeSchema = z.object({
  title: z.string().trim().min(1).max(150),
  description: optionalText(1000),
  servings: z
    .number()
    .int()
    .positive()
    .max(1000)
    .nullish()
    .transform((value) => value ?? null),
  ingredients: z.array(RecipeIngredientSchema).min(1).max(100),
  steps: z.array(RecipeStepSchema).min(1).max(60),
  categoryId: z
    .string()
    .uuid()
    .nullish()
    .transform((value) => value ?? null),
  tagIds: z
    .array(z.string().uuid())
    .max(100)
    .default([])
    .transform((ids) => [...new Set(ids)]),
});

export const UpdateRecipeSchema = CreateRecipeSchema.extend({
  version: z.number().int().min(1),
});

export const RecipeScaleSchema = z.number().finite().positive().max(100);

export const AddRecipeToShoppingSchema = z.object({
  scale: RecipeScaleSchema,
  recipeVersion: z.number().int().min(1),
  requestId: z.string().uuid(),
  keys: z.array(z.string().min(1).max(200)).min(1).max(100),
});

export type RecipeAmount = z.output<typeof RecipeAmountSchema>;
export type RecipeIngredient = z.output<typeof RecipeIngredientSchema>;
export type RecipeStep = z.output<typeof RecipeStepSchema>;
export type RecipeContent = z.output<typeof CreateRecipeSchema>;
export type UpdateRecipeRequest = z.output<typeof UpdateRecipeSchema>;
export type AddRecipeToShoppingRequest = z.output<typeof AddRecipeToShoppingSchema>;

export interface Recipe extends RecipeContent {
  recipeId: string;
  familyId: string;
  shareId: string | null;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeEntity extends Recipe {
  PK: string;
  SK: string;
  entityType: 'Recipe';
}

export interface RecipeSummary {
  recipeId: string;
  title: string;
  description: string | null;
  servings: number | null;
  categoryId: string | null;
  tagIds: string[];
  updatedAt: string;
}

/** The only fields that a public link may reveal. */
export type PublicRecipe = Omit<RecipeContent, 'categoryId' | 'tagIds'>;

export interface RecipeShare {
  PK: string;
  SK: string;
  entityType: 'RecipeShare';
  shareId: string;
  familyId: string;
  recipeId: string;
  createdBy: string;
  createdAt: string;
}

/** An amount to buy: one number and an optional unit. */
export interface ShoppingAmount {
  quantity: number;
  unit: string | null;
}

export interface ShoppingReviewRow {
  key: string;
  name: string;
  amounts: ShoppingAmount[];
  onList: { amounts: ShoppingAmount[] } | null;
  inInventory: boolean;
}

export interface ShoppingReview {
  recipeVersion: number;
  rows: ShoppingReviewRow[];
}

export interface ShoppingResult {
  added: string[];
  failed: string[];
}
