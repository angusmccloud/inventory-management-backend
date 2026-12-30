jest.mock('../../../src/models/recipe', () => {
  class RecipeChangedError extends Error {}
  return {
    RecipeChangedError,
    RecipeModel: {
      listSummaries: jest.fn(),
      getById: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      addShare: jest.fn(),
      removeShare: jest.fn(),
      getShare: jest.fn(),
    },
  };
});

import { isValidShareId } from '../../../src/lib/shareId';
import { RecipeChangedError, RecipeModel } from '../../../src/models/recipe';
import { RecipeNotFoundError, RecipeService } from '../../../src/services/recipeService';

const model = RecipeModel as jest.Mocked<typeof RecipeModel>;
const SHARE_ID = 'abcdefghijklmnopqrstuv';
const recipe = {
  recipeId: 'recipe-1',
  familyId: 'family-1',
  title: 'Spaetzle',
  description: null,
  servings: 4,
  ingredients: [],
  steps: [],
  categoryId: 'category-1',
  tagIds: ['tag-1'],
  shareId: SHARE_ID,
  version: 1,
  createdBy: 'member-1',
  updatedBy: 'member-1',
  createdAt: '2026-12-29T00:00:00.000Z',
  updatedAt: '2026-12-29T00:00:00.000Z',
};
const share = { shareId: SHARE_ID, familyId: 'family-1', recipeId: 'recipe-1' } as never;

describe('RecipeService sharing', () => {
  it('returns only recipe content on a public link', async () => {
    model.getShare.mockResolvedValue(share);
    model.getById.mockResolvedValue(recipe);
    expect(Object.keys((await RecipeService.getShared(SHARE_ID)) ?? {}).sort()).toEqual([
      'description',
      'ingredients',
      'servings',
      'steps',
      'title',
    ]);
  });

  it('does not look up a malformed link', async () => {
    await expect(RecipeService.getShared('../nope')).resolves.toBeNull();
    expect(model.getShare).not.toHaveBeenCalled();
  });

  it.each([
    ['the link is unknown', null, recipe],
    ['the recipe is gone', share, null],
    ['sharing moved to a new link', share, { ...recipe, shareId: 'zzzzzzzzzzzzzzzzzzzzzz' }],
  ])('shows nothing when %s', async (_name, storedShare, storedRecipe) => {
    model.getShare.mockResolvedValue(storedShare);
    model.getById.mockResolvedValue(storedRecipe);
    await expect(RecipeService.getShared(SHARE_ID)).resolves.toBeNull();
  });

  it('keeps the existing link when shared again', async () => {
    model.getById.mockResolvedValue(recipe);
    await expect(RecipeService.share('family-1', 'recipe-1', 'member-2')).resolves.toBe(SHARE_ID);
    expect(model.addShare).not.toHaveBeenCalled();
  });

  it('creates an unguessable link with no ids in it', async () => {
    model.getById.mockResolvedValue({ ...recipe, shareId: null });
    const shareId = await RecipeService.share('family-1', 'recipe-1', 'member-2');
    expect(isValidShareId(shareId)).toBe(true);
    expect(shareId).not.toContain('family');
  });

  it('returns the other link when two people share at once', async () => {
    model.getById.mockResolvedValueOnce({ ...recipe, shareId: null }).mockResolvedValueOnce(recipe);
    model.addShare.mockRejectedValueOnce(new RecipeChangedError());
    await expect(RecipeService.share('family-1', 'recipe-1', 'member-2')).resolves.toBe(SHARE_ID);
  });
});

describe('RecipeService', () => {
  it('sorts recipes by title', async () => {
    model.listSummaries.mockResolvedValue([{ title: 'tofu' }, { title: 'Arugula' }] as never);
    const titles = (await RecipeService.list('family-1')).map((item) => item.title);
    expect(titles).toEqual(['Arugula', 'tofu']);
  });

  it('reports a missing recipe', async () => {
    model.getById.mockResolvedValue(null);
    await expect(RecipeService.get('family-1', 'nope')).rejects.toBeInstanceOf(RecipeNotFoundError);
  });
});
