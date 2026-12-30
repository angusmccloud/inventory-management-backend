/**
 * Lambda Warmup Orchestrator
 *
 * Invoked by EventBridge on a schedule to keep all Lambda functions warm.
 * Invokes all functions asynchronously with a warmup event to initialize
 * execution contexts and reduce cold starts.
 */

import { EventBridgeEvent } from 'aws-lambda';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});
const STACK_NAME = process.env['STACK_NAME']!;
const ENVIRONMENT = process.env['ENVIRONMENT']!;

/**
 * Warmup is a prod-only concern. The EventBridge schedule is already disabled
 * outside prod, so this is a second, independent guard: it keeps a manual
 * invoke - or an accidentally re-enabled rule - from warming a non-prod
 * environment. Set from the template so flipping it needs no code change.
 */
const WARMUP_ENABLED = process.env['WARMUP_ENABLED'] === 'true';

/**
 * Functions named `${STACK_NAME}-<name>-${ENVIRONMENT}` in template.yaml.
 *
 * This list must stay in sync with template.yaml. `warmup.drift.test.ts` parses
 * the template and fails the build if the two diverge, so a renamed or added
 * function cannot silently stop being warmed the way it did previously.
 *
 * The orchestrator itself is intentionally absent - warming it would recurse.
 */
const FUNCTION_NAMES = [
  'accept-invitation',
  'acknowledge-notification',
  'add-to-shopping-list',
  'adjust-inventory-quantity',
  'approve-suggestion',
  'archive-inventory-item',
  'authorizer',
  'check-storage-location-name',
  'check-store-name',
  'contact-form',
  'create-family',
  'create-inventory-item',
  'create-invitation',
  'create-nfc-url',
  'create-storage-location',
  'create-store',
  'create-suggestion',
  'dashboard-access',
  'dashboard-adjustment',
  'dashboard-management',
  'delete-inventory-item',
  'delete-storage-location',
  'delete-store',
  'get-family',
  'get-inventory-item',
  'get-invitation',
  'get-member',
  'get-shopping-list-item',
  'get-storage-location',
  'get-store',
  'get-suggestion',
  'get-theme-preference',
  'health',
  'list-family-nfc-urls',
  'list-inventory-items',
  'list-invitations',
  'list-item-nfc-urls',
  'list-members',
  'list-notifications',
  'list-shopping-list',
  'list-storage-locations',
  'list-stores',
  'list-suggestions',
  'list-user-families',
  'nfc-adjustment',
  'pending-invitations',
  'recipe-access',
  'recipe-management',
  'reject-suggestion',
  'remove-from-shopping-list',
  'remove-member',
  'resend-invitation',
  'resolve-notification',
  'respond-pending-invite',
  'revoke-invitation',
  'rotate-nfc-url',
  'update-family',
  'update-inventory-item',
  'update-member',
  'update-shopping-list-item',
  'update-shopping-list-status',
  'update-storage-location',
  'update-store',
  'update-theme-preference',
  'user-settings-delete-confirm',
  'user-settings-delete-request',
  'user-settings-email-confirm',
  'user-settings-email-request',
  'user-settings-me',
  'user-settings-password',
  'user-settings-profile',
];

/**
 * Notification functions are named `notif-<name>-${ENVIRONMENT}` with no stack
 * prefix, so they need their own list and their own name construction.
 *
 * Only the request-serving ones are warmed. notif-imd, notif-daily and
 * notif-weekly are EventBridge-only, so a cold start is never user-visible and
 * warming them would gain nothing while adding a standing risk of firing a
 * digest job if their warmup guard ever regressed.
 */
const UNPREFIXED_FUNCTION_NAMES = ['notif-prefs', 'notif-queue-preview', 'notif-unsub'];

/**
 * Every function this orchestrator is responsible for warming, as fully
 * qualified Lambda names.
 */
export function resolveTargets(stackName: string, environment: string): string[] {
  return [
    ...FUNCTION_NAMES.map((name) => `${stackName}-${name}-${environment}`),
    ...UNPREFIXED_FUNCTION_NAMES.map((name) => `${name}-${environment}`),
  ];
}

export const handler = async (event: EventBridgeEvent<string, unknown>): Promise<void> => {
  if (!WARMUP_ENABLED) {
    console.warn('Warmup is disabled in this environment - no functions invoked', {
      environment: ENVIRONMENT,
    });
    return;
  }

  const targets = resolveTargets(STACK_NAME, ENVIRONMENT);

  console.log('Starting Lambda warmup orchestrator', {
    scheduledTime: event.time,
    functionCount: targets.length,
  });

  // Built per invocation so the timestamp reflects this run rather than the
  // cold start that first loaded the module.
  const warmupEvent = {
    source: 'warmup.orchestrator',
    warmup: true,
    timestamp: new Date().toISOString(),
  };

  const startTime = Date.now();
  const invocations = targets.map(async (fullFunctionName) => {
    try {
      await lambda.send(
        new InvokeCommand({
          FunctionName: fullFunctionName,
          InvocationType: 'Event', // Asynchronous invocation - don't wait for response
          Payload: Buffer.from(JSON.stringify(warmupEvent)),
        })
      );

      return { functionName: fullFunctionName, status: 'success' };
    } catch (error) {
      console.error(`Failed to warm up ${fullFunctionName}:`, error);
      return { functionName: fullFunctionName, status: 'failed', error };
    }
  });

  // Wait for all invocations to complete
  const results = await Promise.all(invocations);

  const successCount = results.filter((r) => r.status === 'success').length;
  const failureCount = results.filter((r) => r.status === 'failed').length;
  const duration = Date.now() - startTime;

  console.log('Warmup orchestrator completed', {
    totalFunctions: targets.length,
    successful: successCount,
    failed: failureCount,
    durationMs: duration,
  });

  // Log failures for monitoring
  if (failureCount > 0) {
    const failures = results.filter((r) => r.status === 'failed');
    console.error('Warmup failures:', failures);
  }
};
