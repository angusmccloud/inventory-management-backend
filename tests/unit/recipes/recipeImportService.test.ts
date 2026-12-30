const mockSend = jest.fn();
jest.mock('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: class {
    send = (...args: unknown[]): unknown => mockSend(...args);
  },
  ConverseCommand: class {
    constructor(public input: unknown) {}
  },
}));
jest.mock('../../../src/models/recipeImportUsage', () => ({
  RecipeImportUsageModel: { record: jest.fn() },
}));
jest.mock('../../../src/lib/logger', () => ({ logger: { info: jest.fn() } }));

import { logger } from '../../../src/lib/logger';
import { RecipeImportUsageModel } from '../../../src/models/recipeImportUsage';
import {
  ImportUnavailableError,
  RecipeImportService,
} from '../../../src/services/recipeImportService';

const amount = (quantity: string, unit: string | null, quantityMax: string | null = null) => ({
  quantity,
  quantityMax,
  unit,
});
const line = (name: string, amounts: unknown[], group: string | null = null) => ({
  name,
  amounts,
  group,
  note: null,
});
const reply = (recipe: object): void => {
  const body = {
    isRecipe: true,
    title: 'Soup',
    titleIsSuggested: false,
    servings: null,
    ingredients: [line('salt', [])],
    steps: [{ heading: null, text: 'Stir' }],
    ...recipe,
  };
  mockSend.mockResolvedValue({ output: { message: { content: [{ text: JSON.stringify(body) }] } } });
};
const run = () => RecipeImportService.import('family-1', 'member-1', 'my secret soup');

describe('RecipeImportService', () => {
  beforeEach(() => {
    process.env['RECIPE_IMPORT_MODEL_ID'] = 'test-model';
  });

  it('is off, and counts nothing, until a model is chosen', async () => {
    delete process.env['RECIPE_IMPORT_MODEL_ID'];
    await expect(run()).rejects.toBeInstanceOf(ImportUnavailableError);
    expect(RecipeImportUsageModel.record).not.toHaveBeenCalled();
  });

  it('writes amounts the way the form reads them', async () => {
    reply({
      ingredients: [
        line('oil', [amount('1/4', 'cup'), amount('2', 'tbsp')], 'Sauce'),
        line('onions', [amount('2', null, '3')], 'Ingredients'),
        line('milk', [amount('3', 'cups', '3')]),
        line('salt', [amount('', null)]),
        line(' ', []),
      ],
    });
    const recipe = await run();
    expect(recipe?.ingredients.map((item) => [item.amount, item.name, item.group])).toEqual([
      ['1/4 cup + 2 tbsp', 'oil', 'Sauce'],
      ['2-3', 'onions', null],
      ['3 cups', 'milk', null],
      ['', 'salt', null],
    ]);
  });

  it('asks for enforced JSON and never logs the text', async () => {
    reply({});
    await run();
    const { input } = mockSend.mock.calls[0][0];
    expect(input.outputConfig.textFormat.type).toBe('json_schema');
    expect(JSON.stringify((logger.info as jest.Mock).mock.calls)).not.toContain('secret');
  });

  it.each([
    ['Soup (Serves 4, or more)', 4, 4],
    ['Servings: 4', 4, 4],
    ['Yield: 4 servings', 4, 4],
    ['Serves 4-6', 6, 6],
    ['4 to 6 servings', 4, 4],
    ['a 4-serving meal', 4, 4],
    ['Dinner for 2 people', 2, 2],
    ['Scrape into 2 large serving bowls', 2, null],
    ['Scrape into 2 serving bowls', 2, null],
    ['Serves 40', 4, null],
    ['2 eggs', 2, null],
  ])('for "%s", a count of %d becomes %p', async (text, servings, expected) => {
    reply({ servings });
    const recipe = await RecipeImportService.import('family-1', 'member-1', text);
    expect(recipe?.servings).toBe(expected);
  });

  it('returns null when there is no recipe', async () => {
    reply({ isRecipe: false, ingredients: [], steps: [] });
    await expect(run()).resolves.toBeNull();
  });

  it.each([
    ['the service fails', () => mockSend.mockRejectedValue(new Error('down'))],
    ['the reply is cut off', () =>
      mockSend.mockResolvedValue({ output: { message: { content: [{ text: '{"isRec' }] } } })],
  ])('reports an outage when %s', async (_name, arrange) => {
    arrange();
    await expect(run()).rejects.toBeInstanceOf(ImportUnavailableError);
  });

  it('does not call the AI service over the limit', async () => {
    (RecipeImportUsageModel.record as jest.Mock).mockRejectedValue(new Error('limit'));
    await expect(run()).rejects.toThrow('limit');
    expect(mockSend).not.toHaveBeenCalled();
  });
});
