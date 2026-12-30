/**
 * Recipe Import Type Definitions and Schemas
 * Feature: 018-recipes
 */

import { z } from 'zod';

export const ImportRecipeSchema = z.object({
  text: z.string().trim().min(1).max(15000),
});

const text = z.string().trim();
const optionalText = text.nullable().transform((value) => value || null);

/** What the model returns. RECIPE_JSON_SCHEMA describes the same shape to the model. */
export const ExtractedRecipeSchema = z.object({
  isRecipe: z.boolean(),
  title: optionalText,
  titleIsSuggested: z.boolean(),
  servings: z.number().nullable(),
  ingredients: z.array(
    z.object({
      group: optionalText,
      amounts: z.array(z.object({ quantity: text, quantityMax: optionalText, unit: optionalText })),
      name: text,
      note: optionalText,
    })
  ),
  steps: z.array(z.object({ heading: optionalText, text })),
});

const object = (properties: Record<string, unknown>): Record<string, unknown> => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
const nullableString = { type: ['string', 'null'] };

export const RECIPE_JSON_SCHEMA = object({
  isRecipe: { type: 'boolean' },
  title: nullableString,
  titleIsSuggested: { type: 'boolean' },
  servings: { type: ['number', 'null'] },
  ingredients: {
    type: 'array',
    items: object({
      group: nullableString,
      amounts: {
        type: 'array',
        items: object({
          quantity: {
            type: 'string',
            description: 'The number exactly as in the text, such as "2", "1 1/2" or "1/4"',
          },
          quantityMax: {
            type: ['string', 'null'],
            description: 'Only for a range such as "2-3": the upper number. Otherwise null',
          },
          unit: { ...nullableString, description: 'As written, or null for countable items' },
        }),
      },
      name: { type: 'string' },
      note: nullableString,
    }),
  },
  steps: {
    type: 'array',
    items: object({ heading: nullableString, text: { type: 'string' } }),
  },
});

export type ExtractedRecipe = z.output<typeof ExtractedRecipeSchema>;

/** A recipe for the user to check. Amounts are text, as they would type them in the form. */
export interface ImportedRecipe {
  title: string | null;
  titleIsSuggested: boolean;
  servings: number | null;
  ingredients: { amount: string; name: string; note: string | null; group: string | null }[];
  steps: { heading: string | null; text: string }[];
}
