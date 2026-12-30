/**
 * RecipeLabelService
 * Business logic for recipe categories and tags
 * Feature: 018-recipes
 */

import { generateUUID } from '../lib/uuid';
import { RecipeLabelModel, RecipeLabelsChangedError } from '../models/recipeLabel';
import { RecipeContent } from '../types/recipe';
import {
  MAX_LABELS_PER_KIND,
  RecipeLabel,
  RecipeLabelKind,
  RecipeLabels,
} from '../types/recipeLabel';

const SAVE_ATTEMPTS = 5;
const LISTS = { category: 'categories', tag: 'tags' } as const;

export class RecipeLabelNotFoundError extends Error {
  constructor() {
    super('Recipe label not found');
    this.name = 'RecipeLabelNotFoundError';
  }
}

/** The name is taken or the list is full. The message is written for the user. */
export class RecipeLabelRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeLabelRejectedError';
  }
}

const isSameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const byName = (labels: RecipeLabel[]): RecipeLabel[] =>
  [...labels].sort((a, b) => a.name.localeCompare(b.name));

const checkNameIsFree = (kind: RecipeLabelKind, others: RecipeLabel[], name: string): void => {
  const taken = others.find((label) => isSameName(label.name, name));
  if (taken) {
    throw new RecipeLabelRejectedError(`You already have a ${kind} called ${taken.name}.`);
  }
};

const kindOf = (labels: RecipeLabels, labelId: string): RecipeLabelKind => {
  const has = (kind: RecipeLabelKind): boolean =>
    labels[LISTS[kind]].some((label) => label.labelId === labelId);
  if (has('category')) {
    return 'category';
  }
  if (has('tag')) {
    return 'tag';
  }
  throw new RecipeLabelNotFoundError();
};

export class RecipeLabelService {
  static async list(familyId: string): Promise<RecipeLabels> {
    const { labels } = await RecipeLabelModel.get(familyId);
    return { categories: byName(labels.categories), tags: byName(labels.tags) };
  }

  static async create(familyId: string, kind: RecipeLabelKind, name: string): Promise<RecipeLabel> {
    const added: RecipeLabel = { labelId: generateUUID(), name };
    await this.change(familyId, (labels) => {
      const current = labels[LISTS[kind]];
      checkNameIsFree(kind, current, name);
      if (current.length >= MAX_LABELS_PER_KIND) {
        const plural = LISTS[kind];
        throw new RecipeLabelRejectedError(`You can have up to ${MAX_LABELS_PER_KIND} ${plural}.`);
      }
      return { ...labels, [LISTS[kind]]: [...current, added] };
    });
    return added;
  }

  static async rename(familyId: string, labelId: string, name: string): Promise<RecipeLabel> {
    const renamed: RecipeLabel = { labelId, name };
    await this.change(familyId, (labels) => {
      const kind = kindOf(labels, labelId);
      const current = labels[LISTS[kind]];
      checkNameIsFree(
        kind,
        current.filter((label) => label.labelId !== labelId),
        name
      );
      return {
        ...labels,
        [LISTS[kind]]: current.map((label) => (label.labelId === labelId ? renamed : label)),
      };
    });
    return renamed;
  }

  /** Recipes keep the deleted id until they are next saved. Readers ignore ids they don't know. */
  static async delete(familyId: string, labelId: string): Promise<void> {
    await this.change(familyId, (labels) => {
      const list = LISTS[kindOf(labels, labelId)];
      return { ...labels, [list]: labels[list].filter((label) => label.labelId !== labelId) };
    });
  }

  /** Drops a category or tags that were deleted while the recipe was being edited. */
  static async keepKnown<T extends RecipeContent>(familyId: string, content: T): Promise<T> {
    if (!content.categoryId && content.tagIds.length === 0) {
      return content;
    }
    const { labels } = await RecipeLabelModel.get(familyId);
    const categoryIds = new Set(labels.categories.map((label) => label.labelId));
    const tagIds = new Set(labels.tags.map((label) => label.labelId));
    return {
      ...content,
      categoryId:
        content.categoryId && categoryIds.has(content.categoryId) ? content.categoryId : null,
      tagIds: content.tagIds.filter((tagId) => tagIds.has(tagId)),
    };
  }

  /** Applies a change to the latest labels, starting again if someone else saves first. */
  private static async change(
    familyId: string,
    apply: (labels: RecipeLabels) => RecipeLabels
  ): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      const { labels, version } = await RecipeLabelModel.get(familyId);
      try {
        await RecipeLabelModel.save(familyId, apply(labels), version);
        return;
      } catch (error) {
        if (!(error instanceof RecipeLabelsChangedError) || attempt === SAVE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
