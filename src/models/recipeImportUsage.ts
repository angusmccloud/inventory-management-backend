/**
 * RecipeImportUsageModel
 * Counts imports per person and per family for each UTC day
 * Feature: 018-recipes
 */

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { docClient, getTableName } from '../lib/dynamodb';
import { KeyBuilder } from '../types/entities';

export const MEMBER_DAILY_LIMIT = 20;
export const FAMILY_DAILY_LIMIT = 50;
const DAY_SECONDS = 24 * 60 * 60;

export class ImportLimitError extends Error {
  constructor(public readonly resetsAt: string) {
    super('Recipe import limit reached');
    this.name = 'ImportLimitError';
  }
}

export class RecipeImportUsageModel {
  /** Counts one import, or throws ImportLimitError and counts nothing. */
  static async record(familyId: string, memberId: string, now = new Date()): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    const dayStart = Date.parse(day) / 1000;
    const count = (Key: Record<string, string>, limit: number) => ({
      Update: {
        TableName: getTableName(),
        Key,
        UpdateExpression: 'SET entityType = :type, #ttl = :ttl ADD imports :one',
        ConditionExpression: 'attribute_not_exists(imports) OR imports < :limit',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':type': 'RecipeImportUsage',
          ':ttl': dayStart + 2 * DAY_SECONDS,
          ':one': 1,
          ':limit': limit,
        },
      },
    });

    try {
      await docClient.send(
        new TransactWriteCommand({
          TransactItems: [
            count(KeyBuilder.memberRecipeImports(memberId, day), MEMBER_DAILY_LIMIT),
            count(KeyBuilder.familyRecipeImports(familyId, day), FAMILY_DAILY_LIMIT),
          ],
        })
      );
    } catch (error) {
      const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
      if (reasons?.some((reason) => reason.Code === 'ConditionalCheckFailed')) {
        throw new ImportLimitError(new Date((dayStart + DAY_SECONDS) * 1000).toISOString());
      }
      throw error;
    }
  }
}
