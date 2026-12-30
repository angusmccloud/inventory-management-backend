/**
 * Recipe Category and Tag Types and Schemas
 * Feature: 018-recipes
 *
 * Categories and tags are both "labels". A recipe has at most one category and any number of tags.
 */

import { z } from 'zod';

export const MAX_LABELS_PER_KIND = 100;

const name = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .transform((value) => value.replace(/\s+/g, ' '));

export const CreateRecipeLabelSchema = z.object({ kind: z.enum(['category', 'tag']), name });
export const RenameRecipeLabelSchema = z.object({ name });

export type RecipeLabelKind = z.output<typeof CreateRecipeLabelSchema>['kind'];

export interface RecipeLabel {
  labelId: string;
  name: string;
}

export interface RecipeLabels {
  categories: RecipeLabel[];
  tags: RecipeLabel[];
}
