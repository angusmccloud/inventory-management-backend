/**
 * RecipeLabelModel
 * Stores a family's recipe categories and tags as one item, so that names stay unique
 * Feature: 018-recipes
 */

import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { docClient, getTableName } from '../lib/dynamodb';
import { KeyBuilder } from '../types/entities';
import { RecipeLabels } from '../types/recipeLabel';

/** Someone else saved the family's labels first. */
export class RecipeLabelsChangedError extends Error {
  constructor() {
    super('Recipe labels were changed by someone else');
    this.name = 'RecipeLabelsChangedError';
  }
}

export class RecipeLabelModel {
  /** `version` is 0 when the family has never saved any. */
  static async get(familyId: string): Promise<{ labels: RecipeLabels; version: number }> {
    const result = await docClient.send(
      new GetCommand({
        TableName: getTableName(),
        Key: KeyBuilder.recipeLabels(familyId),
        ConsistentRead: true,
      })
    );
    return {
      labels: {
        categories: result.Item?.['categories'] ?? [],
        tags: result.Item?.['tags'] ?? [],
      },
      version: result.Item?.['version'] ?? 0,
    };
  }

  /** Saves the labels if `expectedVersion` is still current. */
  static async save(
    familyId: string,
    labels: RecipeLabels,
    expectedVersion: number
  ): Promise<void> {
    try {
      await docClient.send(
        new PutCommand({
          TableName: getTableName(),
          Item: {
            ...KeyBuilder.recipeLabels(familyId),
            entityType: 'RecipeLabels',
            familyId,
            categories: labels.categories,
            tags: labels.tags,
            version: expectedVersion + 1,
            updatedAt: new Date().toISOString(),
          },
          ConditionExpression: 'attribute_not_exists(PK) OR version = :expectedVersion',
          ExpressionAttributeValues: { ':expectedVersion': expectedVersion },
        })
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new RecipeLabelsChangedError();
      }
      throw error;
    }
  }
}
