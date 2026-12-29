/**
 * Delivery ledger utilities to mark/send status per notification/channel/frequency
 */
import { docClient, getTableName } from '../../lib/dynamodb';
import { UpdateCommand, GetCommand } from '@aws-sdk/lib-dynamodb';

const TABLE_NAME = getTableName();

export function ledgerKey(channel: string, frequency: string, memberId?: string) {
  if (memberId) {
    return `${memberId}:${channel}:${frequency}`;
  }
  return `${channel}:${frequency}`;
}

export async function markDelivered(
  familyId: string,
  notificationId: string,
  channel: string,
  frequency: string,
  sentAt?: string,
  memberId?: string
) {
  const key = ledgerKey(channel, frequency, memberId);
  const now = sentAt || new Date().toISOString();
  const itemKey = { PK: `FAMILY#${familyId}`, SK: `NOTIFICATION#${notificationId}` };

  // DynamoDB cannot create an intermediate map as a side effect of setting a nested
  // path, so `SET deliveryLedger.#key = ...` fails with "The document path provided
  // in the update expression is invalid for update" whenever deliveryLedger is
  // absent - which is always the case on the first delivery, since notifications are
  // created without the attribute. Seed the map first, then write the entry.
  // The two paths overlap, so they cannot be combined into a single expression.
  await docClient.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: itemKey,
      UpdateExpression: 'SET #ledger = if_not_exists(#ledger, :empty)',
      // Guards against UpdateItem silently upserting a stub notification if the
      // item was deleted between being read and being marked as delivered.
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeNames: { '#ledger': 'deliveryLedger' },
      ExpressionAttributeValues: { ':empty': {} },
    })
  );

  const params: any = {
    TableName: TABLE_NAME,
    Key: itemKey,
    UpdateExpression: 'SET #ledger.#key = :entry, updatedAt = :now',
    ExpressionAttributeNames: { '#ledger': 'deliveryLedger', '#key': key },
    ExpressionAttributeValues: { ':entry': { lastSentAt: now }, ':now': now },
    // ReturnValues typing in @aws-sdk/lib-dynamodb can be strict; cast to any for flexibility here
    ReturnValues: 'ALL_NEW' as any,
  };

  const res = await docClient.send(new UpdateCommand(params as any));
  return (res as any).Attributes;
}

export async function hasBeenSentRecently(
  familyId: string,
  notificationId: string,
  channel: string,
  frequency: string,
  windowMs: number,
  memberId?: string
) {
  const key = ledgerKey(channel, frequency, memberId);
  // Read the notification item and inspect deliveryLedger for the given channel/frequency
  try {
    const res = await docClient.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { PK: `FAMILY#${familyId}`, SK: `NOTIFICATION#${notificationId}` },
      } as any)
    );

    const item: any = (res as any).Item;
    if (!item || !item['deliveryLedger'] || !item['deliveryLedger'][key]) return false;

    const lastSentAt = item['deliveryLedger'][key].lastSentAt as string | undefined;
    if (!lastSentAt) return false;

    const lastMs = Date.parse(lastSentAt);
    if (Number.isNaN(lastMs)) return false;

    const now = Date.now();
    return now - lastMs <= windowMs;
  } catch (err) {
    // On error, conservatively return false (not recently sent)
    return false;
  }
}

export async function hasBeenDelivered(
  familyId: string,
  notificationId: string,
  channel: string,
  frequency: string,
  memberId?: string
) {
  const memberKey = ledgerKey(channel, frequency, memberId);
  const legacyKey = ledgerKey(channel, frequency);
  try {
    const res = await docClient.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { PK: `FAMILY#${familyId}`, SK: `NOTIFICATION#${notificationId}` },
      } as any)
    );

    const item: any = (res as any).Item;
    if (!item?.deliveryLedger) return false;
    return (
      !!item.deliveryLedger[memberKey]?.lastSentAt ||
      !!item.deliveryLedger[legacyKey]?.lastSentAt
    );
  } catch (err) {
    return false;
  }
}

export default { ledgerKey, markDelivered, hasBeenSentRecently, hasBeenDelivered };
