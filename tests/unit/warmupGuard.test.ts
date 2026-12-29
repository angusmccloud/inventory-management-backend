/**
 * Verifies the orchestrator's prod-only guard.
 *
 * The EventBridge schedule is disabled outside prod, so this covers the second,
 * independent guard: even a manual invoke in a non-prod environment must not
 * warm anything.
 */

const sendMock = jest.fn().mockResolvedValue({});

jest.mock('@aws-sdk/client-lambda', () => ({
  LambdaClient: jest.fn(() => ({ send: sendMock })),
  InvokeCommand: jest.fn((input) => ({ input })),
}));

type Orchestrator = typeof import('../../src/handlers/warmup/orchestrator');

/** Load the module fresh so the module-scoped env snapshot is re-read. */
async function loadWith(env: Record<string, string>): Promise<Orchestrator> {
  jest.resetModules();
  sendMock.mockClear();
  Object.assign(process.env, env);
  return import('../../src/handlers/warmup/orchestrator');
}

const event = { time: '2026-08-14T00:00:00Z' } as never;

describe('warmup orchestrator prod-only guard', () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  it('invokes nothing when WARMUP_ENABLED is not true', async () => {
    const mod = await loadWith({
      STACK_NAME: 'inventory-management-dev',
      ENVIRONMENT: 'dev',
      WARMUP_ENABLED: 'false',
    });

    await mod.handler(event);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it('invokes nothing when WARMUP_ENABLED is absent entirely', async () => {
    const mod = await loadWith({
      STACK_NAME: 'inventory-management-dev',
      ENVIRONMENT: 'dev',
    });
    delete process.env['WARMUP_ENABLED'];

    await mod.handler(event);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it('warms every target when enabled in prod', async () => {
    const mod = await loadWith({
      STACK_NAME: 'inventory-management-prod',
      ENVIRONMENT: 'prod',
      WARMUP_ENABLED: 'true',
    });

    const expected = mod.resolveTargets('inventory-management-prod', 'prod');
    await mod.handler(event);

    expect(sendMock).toHaveBeenCalledTimes(expected.length);
    expect(expected.length).toBeGreaterThan(0);
  });

  it('never targets itself', async () => {
    const mod = await loadWith({
      STACK_NAME: 'inventory-management-prod',
      ENVIRONMENT: 'prod',
      WARMUP_ENABLED: 'true',
    });

    await mod.handler(event);

    const invoked = sendMock.mock.calls.map((c) => c[0].input.FunctionName);
    expect(invoked).not.toContain('inventory-management-prod-warmup-orchestrator-prod');
  });
});
