jest.mock('../../../src/models/shoppingList', () => ({
  ShoppingListModel: { listPendingConsistent: jest.fn(), create: jest.fn(), update: jest.fn() },
}));
jest.mock('../../../src/models/inventory', () => ({
  InventoryItemModel: { listByFamily: jest.fn() },
}));
jest.mock('../../../src/services/recipeService', () => ({ RecipeService: { get: jest.fn() } }));
jest.mock('../../../src/lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

import { InventoryItemModel } from '../../../src/models/inventory';
import { RecipeChangedError } from '../../../src/models/recipe';
import { ShoppingListModel } from '../../../src/models/shoppingList';
import { RecipeService } from '../../../src/services/recipeService';
import { RecipeShoppingService } from '../../../src/services/recipeShoppingService';
import { RecipeIngredient } from '../../../src/types/recipe';
import { ShoppingListItem } from '../../../src/types/shoppingList';

const FAMILY = 'family-1';
const RECIPE = 'recipe-1';
const MEMBER = 'member-1';
const REQUEST = '11111111-1111-4111-8111-111111111111';

const ingredient = (
  name: string,
  amounts: [number, (string | null)?, number?][] = [],
  group: string | null = null
): RecipeIngredient => ({
  name,
  group,
  note: null,
  amounts: amounts.map(([quantity, unit = null, quantityMax]) => ({
    quantity,
    unit: unit ?? null,
    quantityMax: quantityMax ?? null,
  })),
});

/** In-memory stand-in for the shopping list table, including version checks. */
let list: ShoppingListItem[];

const entry = (name: string, quantity: number | null, unit: string | null = null, extra = {}) =>
  ({
    shoppingItemId: `item-${list.length + 1}`,
    name,
    quantity,
    unit,
    version: 1,
    status: 'pending',
    ...extra,
  }) as unknown as ShoppingListItem;

const useRecipe = (ingredients: RecipeIngredient[]): void => {
  (RecipeService.get as jest.Mock).mockResolvedValue({
    recipeId: RECIPE,
    familyId: FAMILY,
    title: 'Fajitas',
    version: 4,
    ingredients,
  });
};

const add = (keys: string[], scale = 1, requestId = REQUEST) =>
  RecipeShoppingService.add(FAMILY, RECIPE, MEMBER, { scale, recipeVersion: 4, requestId, keys });

const contents = () => list.map(({ name, quantity, unit }) => [name, quantity, unit]);

beforeEach(() => {
  list = [];
  (InventoryItemModel.listByFamily as jest.Mock).mockResolvedValue([]);
  (ShoppingListModel.listPendingConsistent as jest.Mock).mockImplementation(async () =>
    list.map((item) => ({ ...item }))
  );
  (ShoppingListModel.create as jest.Mock).mockImplementation(async (_family, _member, data) => {
    const item = entry(data.name, data.quantity, data.unit, data);
    list.push(item);
    return { ...item };
  });
  (ShoppingListModel.update as jest.Mock).mockImplementation(async (_family, id, version, data) => {
    const index = list.findIndex((item) => item.shoppingItemId === id);
    const current = list[index] as ShoppingListItem;
    if (current.version !== version) throw new Error('OPTIMISTIC_LOCK_CONFLICT');
    list[index] = { ...current, ...data, version: version + 1 };
    return { ...list[index] };
  });
});

describe('RecipeShoppingService.review', () => {
  it('scales amounts and combines an ingredient used in two groups', async () => {
    useRecipe([
      ingredient('Soy Sauce', [[0.25, 'cups']], 'Tofu'),
      ingredient('Soy sauce', [[0.25, 'cups'], [2, 'tablespoons']], 'Sauce'),
      ingredient('Salt and pepper'),
    ]);

    const { rows, recipeVersion } = await RecipeShoppingService.review(FAMILY, RECIPE, 2);

    expect(recipeVersion).toBe(4);
    expect(rows).toEqual([
      {
        key: 'soy sauce',
        name: 'Soy Sauce',
        amounts: [{ quantity: 1.25, unit: 'cups' }],
        onList: null,
        inInventory: false,
      },
      expect.objectContaining({ name: 'Salt and pepper', amounts: [] }),
    ]);
  });

  it('shows what is on the list and what is in stock', async () => {
    useRecipe([ingredient('bell pepper', [[2]]), ingredient('rice', [[1, 'cup']])]);
    list.push(entry('Bell Peppers', 1));
    (InventoryItemModel.listByFamily as jest.Mock).mockResolvedValue([
      { name: 'Rice', quantity: 0 },
      { name: 'bell pepper', quantity: 4 },
    ]);

    const { rows } = await RecipeShoppingService.review(FAMILY, RECIPE, 1);

    expect(rows[0]).toMatchObject({
      amounts: [{ quantity: 2, unit: null }],
      onList: { amounts: [{ quantity: 1, unit: null }] },
      inInventory: true,
    });
    expect(rows[1]).toMatchObject({ onList: null, inInventory: false });
  });
});

describe('RecipeShoppingService.add', () => {
  it('turns 1 pepper on the list plus 2 from a recipe into 3', async () => {
    list.push(entry('Bell pepper', 1, null, { recipes: [{ recipeId: 'other', title: 'Chili' }] }));
    useRecipe([ingredient('bell peppers', [[2, 'medium']])]);

    await expect(add(['bell pepper'])).resolves.toEqual({ added: ['bell pepper'], failed: [] });

    expect(contents()).toEqual([['Bell pepper', 3, null]]);
    expect(list[0]?.recipes).toEqual([
      { recipeId: 'other', title: 'Chili' },
      { recipeId: RECIPE, title: 'Fajitas' },
    ]);
  });

  it('adds only the chosen ingredients, scaled', async () => {
    useRecipe([ingredient('flour', [[0.5, 'cup']]), ingredient('salt', [[1, 'tsp']])]);
    await add(['flour'], 3);
    expect(contents()).toEqual([['flour', 1.5, 'cup']]);
  });

  it('keeps both amounts when units do not combine', async () => {
    list.push(entry('parsley', 1, 'bunch'));
    useRecipe([ingredient('parsley', [[0.5, 'cup']])]);
    await add(['parsley']);
    expect(contents()).toEqual([
      ['parsley', 1, 'bunch'],
      ['parsley', 0.5, 'cup'],
    ]);
  });

  it('gives an entry with no amount the amount from the recipe', async () => {
    list.push(entry('Eggs', null));
    useRecipe([ingredient('eggs', [[2]])]);
    await add(['egg']);
    expect(contents()).toEqual([['Eggs', 2, null]]);
  });

  it('leaves the amount alone when the recipe gives none', async () => {
    list.push(entry('Salt', 2, 'boxes'));
    useRecipe([ingredient('salt')]);
    await add(['salt']);
    expect(contents()).toEqual([['Salt', 2, 'boxes']]);
    expect(list[0]?.recipes).toHaveLength(1);
  });

  it('does not add twice when the same request is repeated', async () => {
    list.push(entry('bell pepper', 1));
    useRecipe([ingredient('bell pepper', [[2]]), ingredient('rice', [[1, 'cup'], [1, 'bag']])]);
    await add(['bell pepper', 'rice']);
    await add(['bell pepper', 'rice']);
    expect(contents()).toEqual([
      ['bell pepper', 3, null],
      ['rice', 1, 'cup'],
      ['rice', 1, 'bag'],
    ]);
  });

  it('adds again when the user really shops for the recipe twice', async () => {
    useRecipe([ingredient('bell pepper', [[2]])]);
    await add(['bell pepper']);
    await add(['bell pepper'], 1, '22222222-2222-4222-8222-222222222222');
    expect(contents()).toEqual([['bell pepper', 4, null]]);
    expect(list[0]?.recipes).toHaveLength(1);
  });

  it('re-reads the list when someone else changes the entry first', async () => {
    list.push(entry('bell pepper', 5, null, { version: 2 }));
    (ShoppingListModel.listPendingConsistent as jest.Mock).mockResolvedValueOnce([
      { ...list[0], quantity: 1, version: 1 },
    ]);
    useRecipe([ingredient('bell pepper', [[2]])]);
    await add(['bell pepper']);
    expect(contents()).toEqual([['bell pepper', 7, null]]);
  });

  it('reports the ones that failed and still adds the rest', async () => {
    const create = (ShoppingListModel.create as jest.Mock).getMockImplementation();
    (ShoppingListModel.create as jest.Mock).mockImplementation(async (...args) => {
      if (args[2].name === 'salt') throw new Error('boom');
      return create?.(...args);
    });
    useRecipe([ingredient('salt'), ingredient('rice', [[1, 'cup']])]);
    await expect(add(['salt', 'rice', 'gone'])).resolves.toEqual({
      added: ['rice'],
      failed: ['gone', 'salt'],
    });
  });

  it('uses the preferred store of the same inventory item', async () => {
    (InventoryItemModel.listByFamily as jest.Mock).mockResolvedValue([
      { name: 'Rice', quantity: 0, preferredStoreId: 'store-9' },
    ]);
    useRecipe([ingredient('rice', [[1, 'cup']])]);
    await add(['rice']);
    expect(list[0]).toMatchObject({ storeId: 'store-9' });
  });

  it('shortens a long name on the list and still finds it next time', async () => {
    const name = `very ${'long '.repeat(25)}name`;
    useRecipe([ingredient(name, [[1]])]);
    const { rows } = await RecipeShoppingService.review(FAMILY, RECIPE, 1);
    const key = rows[0]?.key as string;
    await add([key]);
    await add([key], 1, '22222222-2222-4222-8222-222222222222');
    expect(list).toHaveLength(1);
    expect(list[0]?.name.length).toBeLessThanOrEqual(100);
    expect(list[0]?.quantity).toBe(2);
  });

  it('refuses when the recipe changed after the review', async () => {
    useRecipe([ingredient('rice')]);
    await expect(
      RecipeShoppingService.add(FAMILY, RECIPE, MEMBER, {
        scale: 1,
        recipeVersion: 3,
        requestId: REQUEST,
        keys: ['rice'],
      })
    ).rejects.toBeInstanceOf(RecipeChangedError);
    expect(list).toHaveLength(0);
  });
});
