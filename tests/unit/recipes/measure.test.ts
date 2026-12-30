import {
  addAmounts,
  combineAmounts,
  looksLikeSameItem,
  normalizeName,
  toShoppingAmount,
} from '../../../src/lib/measure';

const amount = (quantity: number, unit: string | null = null) => ({ quantity, unit });

describe('addAmounts', () => {
  it.each([
    ['plain counts', amount(1), amount(2), amount(3)],
    ['the same unit written differently', amount(1, 'cup'), amount(2, 'Cups'), amount(3, 'cup')],
    ['cups and tablespoons', amount(0.25, 'cup'), amount(2, 'tbsp'), amount(0.375, 'cup')],
    ['tablespoons and cups', amount(2, 'tablespoons'), amount(0.25, 'cups'), amount(0.375, 'cups')],
    ['T and t', amount(1, 'T'), amount(3, 't'), amount(2, 'T')],
    ['ounces and pounds', amount(8, 'oz'), amount(1, 'lb'), amount(1.5, 'lb')],
    ['unknown units', amount(1, 'bunch'), amount(1, 'bunches'), amount(2, 'bunch')],
    ['sizes and counts', amount(1), amount(2, 'medium'), amount(3)],
  ])('adds %s', (_name, a, b, expected) => {
    expect(addAmounts(a, b)).toEqual(expected);
  });

  it.each([
    [amount(1, 'bunch'), amount(0.5, 'cup')],
    [amount(8, 'oz'), amount(100, 'g')],
    [amount(2), amount(1, 'cup')],
  ])('does not add %p and %p', (a, b) => {
    expect(addAmounts(a, b)).toBeNull();
  });

  it('adds thirds back to a whole', () => {
    expect(combineAmounts([amount(1 / 3), amount(1 / 3), amount(1 / 3)])).toEqual([amount(1)]);
  });
});

describe('toShoppingAmount', () => {
  it('scales, and buys the upper end of a range', () => {
    expect(toShoppingAmount({ quantity: 2, quantityMax: 3, unit: null }, 2)).toEqual(amount(6));
  });
});

describe('normalizeName', () => {
  it.each([
    ['Bell Peppers', 'bell pepper'],
    ['tomatoes', 'tomato'],
    ['Bay leaves', 'bay leaf'],
    ['cookies', 'cookie'],
    ['cranberries', 'cranberry'],
    ['Gruyère', 'gruyere'],
    ['extra-virgin olive oil', 'extra virgin olive oil'],
    ['radishes', 'radish'],
  ])('treats %s and %s as the same', (a, b) => {
    expect(normalizeName(a)).toBe(normalizeName(b));
  });

  it.each(['asparagus', 'hummus', 'couscous'])('keeps %s', (name) => {
    expect(normalizeName(name)).toBe(name);
  });
});

describe('looksLikeSameItem', () => {
  it.each([
    ['olive oil', 'Extra-virgin olive oil', true],
    ['Eggs', 'egg', true],
    ['pepper', 'bell pepper', false],
    ['peanut butter', 'butter', false],
    ['olive oil', 'olive oil mayo', false],
    ['???', '!!!', false],
  ])('%s / %s -> %s', (a, b, expected) => {
    expect(looksLikeSameItem(a, b)).toBe(expected);
  });
});
