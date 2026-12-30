jest.mock('../../../src/models/member', () => ({ MemberModel: { getById: jest.fn() } }));
jest.mock('../../../src/services/recipeService', () => {
  class RecipeNotFoundError extends Error {}
  return {
    RecipeNotFoundError,
    RecipeService: {
      list: jest.fn(),
      get: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      share: jest.fn(),
      stopSharing: jest.fn(),
      getShared: jest.fn(),
    },
  };
});
jest.mock('../../../src/services/recipeShoppingService', () => ({
  RecipeShoppingService: { review: jest.fn(), add: jest.fn() },
}));

import { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { readFileSync } from 'fs';
import { join } from 'path';
import { handler as publicHandler } from '../../../src/handlers/recipes/recipeAccessHandler';
import { handler } from '../../../src/handlers/recipes/recipeHandler';
import { MemberModel } from '../../../src/models/member';
import { RecipeChangedError } from '../../../src/models/recipe';
import { RecipeNotFoundError, RecipeService } from '../../../src/services/recipeService';
import { RecipeShoppingService } from '../../../src/services/recipeShoppingService';

const BASE = '/families/{familyId}/recipes';
const context = { awsRequestId: 'request-1' } as Context;
const token = `x.${Buffer.from(JSON.stringify({ sub: 'member-1', email: 'a@b.co' })).toString('base64')}.x`;
const recipeBody = {
  title: ' Spaetzle ',
  servings: 4,
  ingredients: [{ name: 'Flour', amounts: [{ quantity: 4, unit: 'cups' }] }, { name: 'Pepper' }],
  steps: [{ text: 'Mix' }],
};

const send = (method: string, resource: string, body?: unknown, query = {}, signedIn = true) =>
  handler(
    {
      httpMethod: method,
      resource,
      headers: signedIn ? { Authorization: `Bearer ${token}` } : {},
      pathParameters: { familyId: 'family-1', recipeId: 'recipe-1' },
      queryStringParameters: query,
      body: body === undefined ? null : JSON.stringify(body),
    } as unknown as APIGatewayProxyEvent,
    context
  );

const signInAs = (role: string | null, status = 'active'): void => {
  (MemberModel.getById as jest.Mock).mockResolvedValue(role && { role, status });
};

const ADMIN_ONLY: [string, string][] = [
  ['POST', BASE],
  ['PUT', `${BASE}/{recipeId}`],
  ['DELETE', `${BASE}/{recipeId}`],
  ['DELETE', `${BASE}/{recipeId}/share`],
  ['GET', `${BASE}/{recipeId}/shopping`],
  ['POST', `${BASE}/{recipeId}/shopping`],
];
const MEMBERS: [string, string][] = [
  ['GET', BASE],
  ['GET', `${BASE}/{recipeId}`],
  ['POST', `${BASE}/{recipeId}/share`],
];

describe('recipe permissions', () => {
  it.each(ADMIN_ONLY)('refuses a suggester: %s %s', async (method, resource) => {
    signInAs('suggester');
    expect((await send(method, resource, {})).statusCode).toBe(403);
  });

  it.each(MEMBERS)('allows a suggester: %s %s', async (method, resource) => {
    signInAs('suggester');
    expect((await send(method, resource)).statusCode).toBe(200);
  });

  it.each([...ADMIN_ONLY, ...MEMBERS])('refuses other families: %s %s', async (method, resource) => {
    signInAs(null);
    expect((await send(method, resource, {})).statusCode).toBe(403);
  });

  it('refuses a removed member and an anonymous user', async () => {
    signInAs('admin', 'removed');
    expect((await send('GET', BASE)).statusCode).toBe(403);
    expect((await send('GET', BASE, undefined, {}, false)).statusCode).toBe(401);
  });
});

describe('recipe requests', () => {
  beforeEach(() => signInAs('admin'));

  it('fills in defaults and trims before saving', async () => {
    (RecipeService.create as jest.Mock).mockResolvedValue({});
    expect((await send('POST', BASE, recipeBody)).statusCode).toBe(201);
    expect(RecipeService.create).toHaveBeenCalledWith('family-1', 'member-1', {
      title: 'Spaetzle',
      description: null,
      servings: 4,
      ingredients: [
        {
          name: 'Flour',
          note: null,
          group: null,
          amounts: [{ quantity: 4, quantityMax: null, unit: 'cups' }],
        },
        { name: 'Pepper', note: null, group: null, amounts: [] },
      ],
      steps: [{ heading: null, text: 'Mix' }],
    });
  });

  it.each([
    ['no title', { ...recipeBody, title: ' ' }],
    ['no ingredients', { ...recipeBody, ingredients: [] }],
    ['no steps', { ...recipeBody, steps: [] }],
    [
      'a backwards range',
      { ...recipeBody, ingredients: [{ name: 'a', amounts: [{ quantity: 3, quantityMax: 2 }] }] },
    ],
  ])('rejects %s', async (_name, body) => {
    expect((await send('POST', BASE, body)).statusCode).toBe(400);
  });

  it.each(['0', '-1', 'abc', '101'])('rejects a scale of %s', async (scale) => {
    const response = await send('GET', `${BASE}/{recipeId}/shopping`, undefined, { scale });
    expect(response.statusCode).toBe(400);
    expect(RecipeShoppingService.review).not.toHaveBeenCalled();
  });

  it.each([
    [404, () => new RecipeNotFoundError()],
    [409, () => new RecipeChangedError()],
    [500, () => new Error('secret detail')],
  ])('returns %d with a readable message', async (status, error) => {
    (RecipeService.update as jest.Mock).mockRejectedValue(error());
    const response = await send('PUT', `${BASE}/{recipeId}`, { ...recipeBody, version: 1 });
    expect(response.statusCode).toBe(status);
    expect(JSON.parse(response.body).error.message).toEqual(expect.any(String));
    expect(response.body).not.toContain('secret detail');
  });

  it('has a route in the template for every route in the handler', () => {
    const template = readFileSync(join(__dirname, '../../../template.yaml'), 'utf8');
    const block = template.slice(
      template.indexOf('RecipeManagementFunction:'),
      template.indexOf('RecipeAccessFunction:')
    );
    const declared = [...block.matchAll(/Path: (\S+)\n\s+Method: (\w+)/g)].map(
      (match) => `${match[2]} ${match[1]}`
    );
    expect(declared.sort()).toEqual([...ADMIN_ONLY, ...MEMBERS].map((r) => r.join(' ')).sort());
  });
});

describe('public recipe', () => {
  const open = () =>
    publicHandler({ pathParameters: { shareId: 'x' } } as unknown as APIGatewayProxyEvent, context);

  it('needs no sign-in, and returns 404 for a dead link', async () => {
    (RecipeService.getShared as jest.Mock).mockResolvedValueOnce({ title: 'A' });
    expect((await open()).statusCode).toBe(200);
    (RecipeService.getShared as jest.Mock).mockResolvedValueOnce(null);
    expect((await open()).statusCode).toBe(404);
  });
});
