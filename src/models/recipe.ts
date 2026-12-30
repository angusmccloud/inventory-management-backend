/**
 * RecipeModel
 * Data access layer for recipes and their share links
 * Feature: 018-recipes
 */

import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { docClient, getTableName } from '../lib/dynamodb';
import { generateUUID } from '../lib/uuid';
import { KeyBuilder, QueryPatterns } from '../types/entities';
import { Recipe, RecipeContent, RecipeEntity, RecipeShare, RecipeSummary } from '../types/recipe';

/** The recipe changed, or was deleted, since the caller last read it. */
export class RecipeChangedError extends Error {
  constructor() {
    super('Recipe was changed by someone else');
    this.name = 'RecipeChangedError';
  }
}

const isConditionFailure = (error: unknown): boolean =>
  error instanceof Error &&
  ['ConditionalCheckFailedException', 'TransactionCanceledException'].includes(error.name);

/** Recipes saved before categories and tags existed have neither field. */
const withLabels = <T extends { categoryId?: string | null; tagIds?: string[] }>(recipe: T) => ({
  ...recipe,
  categoryId: recipe.categoryId ?? null,
  tagIds: recipe.tagIds ?? [],
});

const toRecipe = (entity: RecipeEntity): Recipe => {
  const { PK: _pk, SK: _sk, entityType: _type, ...recipe } = entity;
  return { ...withLabels(recipe), shareId: recipe.shareId ?? null };
};

export class RecipeModel {
  static async create(familyId: string, memberId: string, content: RecipeContent): Promise<Recipe> {
    const recipeId = generateUUID();
    const now = new Date().toISOString();
    const entity: RecipeEntity = {
      ...KeyBuilder.recipe(familyId, recipeId),
      entityType: 'Recipe',
      ...content,
      recipeId,
      familyId,
      shareId: null,
      version: 1,
      createdBy: memberId,
      updatedBy: memberId,
      createdAt: now,
      updatedAt: now,
    };

    await docClient.send(new PutCommand({ TableName: getTableName(), Item: entity }));
    return toRecipe(entity);
  }

  static async getById(familyId: string, recipeId: string): Promise<Recipe | null> {
    const result = await docClient.send(
      new GetCommand({
        TableName: getTableName(),
        Key: KeyBuilder.recipe(familyId, recipeId),
        ConsistentRead: true,
      })
    );
    return result.Item ? toRecipe(result.Item as RecipeEntity) : null;
  }

  static async listSummaries(familyId: string): Promise<RecipeSummary[]> {
    const summaries: RecipeSummary[] = [];
    let startKey: Record<string, unknown> | undefined;

    do {
      const result = await docClient.send(
        new QueryCommand({
          TableName: getTableName(),
          ...QueryPatterns.listRecipes(familyId),
          ProjectionExpression:
            'recipeId, title, description, servings, categoryId, tagIds, updatedAt',
          ExclusiveStartKey: startKey,
        })
      );
      summaries.push(...((result.Items ?? []) as RecipeSummary[]).map(withLabels));
      startKey = result.LastEvaluatedKey;
    } while (startKey);

    return summaries;
  }

  /** Replaces the recipe's content if `expectedVersion` is still current. */
  static async update(
    familyId: string,
    recipeId: string,
    memberId: string,
    expectedVersion: number,
    content: RecipeContent
  ): Promise<Recipe> {
    try {
      const result = await docClient.send(
        new UpdateCommand({
          TableName: getTableName(),
          Key: KeyBuilder.recipe(familyId, recipeId),
          UpdateExpression:
            'SET title = :title, description = :description, servings = :servings, ' +
            'ingredients = :ingredients, steps = :steps, categoryId = :categoryId, ' +
            'tagIds = :tagIds, updatedBy = :memberId, ' +
            'updatedAt = :now, version = version + :one',
          ConditionExpression: 'version = :expectedVersion',
          ExpressionAttributeValues: {
            ':title': content.title,
            ':description': content.description,
            ':servings': content.servings,
            ':ingredients': content.ingredients,
            ':steps': content.steps,
            ':categoryId': content.categoryId,
            ':tagIds': content.tagIds,
            ':memberId': memberId,
            ':now': new Date().toISOString(),
            ':one': 1,
            ':expectedVersion': expectedVersion,
          },
          ReturnValues: 'ALL_NEW',
        })
      );
      return toRecipe(result.Attributes as RecipeEntity);
    } catch (error) {
      if (isConditionFailure(error)) {
        throw new RecipeChangedError();
      }
      throw error;
    }
  }

  /** Deletes the recipe and its share link together. */
  static async delete(recipe: Recipe): Promise<void> {
    await this.transact([
      {
        Delete: {
          TableName: getTableName(),
          Key: KeyBuilder.recipe(recipe.familyId, recipe.recipeId),
          ...this.shareIsStill(recipe.shareId),
        },
      },
      ...this.deleteShare(recipe.shareId),
    ]);
  }

  static async addShare(recipe: Recipe, shareId: string, memberId: string): Promise<void> {
    const share: RecipeShare = {
      ...KeyBuilder.recipeShare(shareId),
      entityType: 'RecipeShare',
      shareId,
      familyId: recipe.familyId,
      recipeId: recipe.recipeId,
      createdBy: memberId,
      createdAt: new Date().toISOString(),
    };

    await this.transact([
      {
        Update: {
          TableName: getTableName(),
          Key: KeyBuilder.recipe(recipe.familyId, recipe.recipeId),
          UpdateExpression: 'SET shareId = :shareId',
          ConditionExpression: 'attribute_exists(PK) AND shareId = :none',
          ExpressionAttributeValues: { ':shareId': shareId, ':none': null },
        },
      },
      {
        Put: {
          TableName: getTableName(),
          Item: share,
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
    ]);
  }

  static async removeShare(recipe: Recipe): Promise<void> {
    const condition = this.shareIsStill(recipe.shareId);
    await this.transact([
      {
        Update: {
          TableName: getTableName(),
          Key: KeyBuilder.recipe(recipe.familyId, recipe.recipeId),
          UpdateExpression: 'SET shareId = :none',
          ConditionExpression: condition.ConditionExpression,
          ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':none': null },
        },
      },
      ...this.deleteShare(recipe.shareId),
    ]);
  }

  static async getShare(shareId: string): Promise<RecipeShare | null> {
    const result = await docClient.send(
      new GetCommand({
        TableName: getTableName(),
        Key: KeyBuilder.recipeShare(shareId),
        ConsistentRead: true,
      })
    );
    return (result.Item as RecipeShare | undefined) ?? null;
  }

  /** Stops a link created a moment ago from being left behind. */
  private static shareIsStill(shareId: string | null) {
    return {
      ConditionExpression: 'attribute_exists(PK) AND shareId = :currentShareId',
      ExpressionAttributeValues: { ':currentShareId': shareId },
    };
  }

  private static deleteShare(shareId: string | null) {
    return shareId
      ? [{ Delete: { TableName: getTableName(), Key: KeyBuilder.recipeShare(shareId) } }]
      : [];
  }

  private static async transact(
    items: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>
  ): Promise<void> {
    try {
      await docClient.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (error) {
      if (isConditionFailure(error)) {
        throw new RecipeChangedError();
      }
      throw error;
    }
  }
}
