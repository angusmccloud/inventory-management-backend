/**
 * Enforces the policy that every Lambda in this stack runs on on-demand
 * concurrency - no reserved capacity, no provisioned capacity, in any
 * environment.
 *
 * A reserved concurrency limit of 10 was once set by hand on a dev function.
 * Because it was applied outside CloudFormation it survived every deploy and
 * quietly held 10 execution slots out of the account pool. This test prevents
 * the same settings from being introduced through the template.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const TEMPLATE = readFileSync(join(__dirname, '../../template.yaml'), 'utf8');

/** Template lines that are neither blank nor a YAML comment. */
function activeLinesMatching(pattern: RegExp): string[] {
  return TEMPLATE.split('\n')
    .map((line, i) => ({ line, no: i + 1 }))
    .filter(({ line }) => !/^\s*#/.test(line))
    .filter(({ line }) => pattern.test(line))
    .map(({ line, no }) => `${no}: ${line.trim()}`);
}

describe('on-demand concurrency policy', () => {
  it('declares no reserved concurrency', () => {
    expect(activeLinesMatching(/ReservedConcurrentExecutions/)).toEqual([]);
  });

  it('declares no provisioned concurrency', () => {
    expect(activeLinesMatching(/ProvisionedConcurrency/)).toEqual([]);
  });

  it('pins no function to a scaling or throttling config', () => {
    // SAM sugar that would reintroduce capacity reservation by another name.
    expect(activeLinesMatching(/\bScalingConfig\b|MaximumConcurrency/)).toEqual([]);
  });
});
