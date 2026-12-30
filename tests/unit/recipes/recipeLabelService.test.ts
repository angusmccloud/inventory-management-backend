jest.mock('../../../src/models/recipeLabel', () => {
  class RecipeLabelsChangedError extends Error {}
  return { RecipeLabelsChangedError, RecipeLabelModel: { get: jest.fn(), save: jest.fn() } };
});

import { RecipeLabelModel, RecipeLabelsChangedError } from '../../../src/models/recipeLabel';
import {
  RecipeLabelNotFoundError,
  RecipeLabelRejectedError,
  RecipeLabelService,
} from '../../../src/services/recipeLabelService';
import { RecipeLabels } from '../../../src/types/recipeLabel';

const model = RecipeLabelModel as jest.Mocked<typeof RecipeLabelModel>;
let stored: { labels: RecipeLabels; version: number };

beforeEach(() => {
  stored = {
    labels: {
      categories: [
        { labelId: 'c1', name: 'Dinner' },
        { labelId: 'c2', name: 'breakfast' },
      ],
      tags: [{ labelId: 't1', name: 'Fast' }],
    },
    version: 3,
  };
  model.get.mockImplementation(async () => stored);
  model.save.mockReset();
  model.save.mockImplementation(async (_familyId, labels, version) => {
    if (version !== stored.version) throw new RecipeLabelsChangedError();
    stored = { labels, version: version + 1 };
  });
});

const names = async () => {
  const { categories, tags } = await RecipeLabelService.list('f1');
  return [categories.map((label) => label.name), tags.map((label) => label.name)];
};

describe('RecipeLabelService', () => {
  it('lists by name and adds to the right list', async () => {
    await RecipeLabelService.create('f1', 'category', 'Cocktails');
    await RecipeLabelService.create('f1', 'tag', 'Dinner');
    expect(await names()).toEqual([
      ['breakfast', 'Cocktails', 'Dinner'],
      ['Dinner', 'Fast'],
    ]);
  });

  it('refuses a name that is already used, whatever its capitals', async () => {
    await expect(RecipeLabelService.create('f1', 'category', 'DINNER')).rejects.toThrow(
      'You already have a category called Dinner.'
    );
    await expect(RecipeLabelService.rename('f1', 'c2', 'dinner')).rejects.toBeInstanceOf(
      RecipeLabelRejectedError
    );
    expect(model.save).not.toHaveBeenCalled();
  });

  it('refuses a second identical name added at the same moment', async () => {
    model.save.mockImplementationOnce(async () => {
      stored = {
        labels: { ...stored.labels, tags: [{ labelId: 't2', name: 'Vegetarian' }] },
        version: 4,
      };
      throw new RecipeLabelsChangedError();
    });
    await expect(RecipeLabelService.create('f1', 'tag', 'vegetarian')).rejects.toBeInstanceOf(
      RecipeLabelRejectedError
    );
  });

  it('renames, including only the capitals, and deletes', async () => {
    await RecipeLabelService.rename('f1', 'c2', 'Breakfast');
    await RecipeLabelService.delete('f1', 't1');
    expect(await names()).toEqual([['Breakfast', 'Dinner'], []]);
    await expect(RecipeLabelService.delete('f1', 't1')).rejects.toBeInstanceOf(
      RecipeLabelNotFoundError
    );
  });

  it('stops at the limit', async () => {
    stored.labels.tags = Array.from({ length: 100 }, (_, i) => ({ labelId: `${i}`, name: `${i}` }));
    await expect(RecipeLabelService.create('f1', 'tag', 'more')).rejects.toThrow('up to 100 tags');
  });

  it('drops labels a recipe can no longer use, including a tag sent as a category', async () => {
    const content = { categoryId: 't1', tagIds: ['t1', 'gone'] } as never;
    expect(await RecipeLabelService.keepKnown('f1', content)).toEqual({
      categoryId: null,
      tagIds: ['t1'],
    });
  });
});
