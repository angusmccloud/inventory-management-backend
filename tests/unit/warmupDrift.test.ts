/**
 * Guards the warmup orchestrator against drifting out of sync with template.yaml.
 *
 * The orchestrator previously carried a hand-maintained list of function names.
 * It drifted: ten entries pointed at functions that had been consolidated or
 * renamed (so every run threw ResourceNotFoundException every five minutes), and
 * six deployed functions were missing from the list entirely and were never
 * warmed. This test makes that class of drift a build failure.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { resolveTargets } from '../../src/handlers/warmup/orchestrator';

const TEMPLATE = readFileSync(join(__dirname, '../../template.yaml'), 'utf8');

/** Functions declared as `${AWS::StackName}-<name>-${Environment}`. */
function stackPrefixedFunctions(): string[] {
  const re =
    /FunctionName:\s*!Sub\s*'\$\{AWS::StackName\}-([a-z0-9-]+)-\$\{Environment\}'/g;
  return [...TEMPLATE.matchAll(re)].map((m) => m[1] as string);
}

/** Functions declared with a literal prefix, e.g. `notif-daily-${Environment}`. */
function unprefixedFunctions(): string[] {
  const re = /FunctionName:\s*!Sub\s*'([a-z0-9-]+)-\$\{Environment\}'/g;
  return [...TEMPLATE.matchAll(re)].map((m) => m[1] as string);
}

describe('warmup orchestrator / template.yaml drift', () => {
  const targets = resolveTargets('STACK', 'ENV');

  it('warms every stack-prefixed function except itself', () => {
    const expected = stackPrefixedFunctions()
      .filter((n) => n !== 'warmup-orchestrator')
      .map((n) => `STACK-${n}-ENV`)
      .sort();

    const actual = targets.filter((t) => t.startsWith('STACK-')).sort();

    expect(actual).toEqual(expect.arrayContaining(expected));
    expect(expected).toEqual(expect.arrayContaining(actual));
  });

  it('never warms itself, which would recurse', () => {
    expect(targets).not.toContain('STACK-warmup-orchestrator-ENV');
  });

  it('only targets functions that actually exist in the template', () => {
    const known = new Set([
      ...stackPrefixedFunctions().map((n) => `STACK-${n}-ENV`),
      ...unprefixedFunctions().map((n) => `${n}-ENV`),
    ]);

    const unknown = targets.filter((t) => !known.has(t));
    expect(unknown).toEqual([]);
  });

  it('does not warm EventBridge-only notification jobs', () => {
    // Cold starts are invisible for scheduled jobs, and warming a digest job
    // risks firing it if its warmup guard ever regresses.
    expect(targets).not.toContain('notif-daily-ENV');
    expect(targets).not.toContain('notif-weekly-ENV');
    expect(targets).not.toContain('notif-imd-ENV');
  });

  it('emits no duplicate targets', () => {
    expect(targets).toHaveLength(new Set(targets).size);
  });
});
