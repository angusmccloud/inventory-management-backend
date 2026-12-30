/**
 * Units, combining amounts, and matching ingredient names
 * Feature: 018-recipes
 */

import { RecipeAmount, ShoppingAmount } from '../types/recipe';

type Dimension = 'volume' | 'weight' | 'metricWeight' | 'metricVolume';

interface KnownUnit {
  dimension: Dimension;
  /** Size relative to the smallest unit in the same dimension. */
  size: number;
  label: string;
}

const tsp: KnownUnit = { dimension: 'volume', size: 1, label: 'tsp' };
const tbsp: KnownUnit = { dimension: 'volume', size: 3, label: 'tbsp' };
const cup: KnownUnit = { dimension: 'volume', size: 48, label: 'cup' };
const oz: KnownUnit = { dimension: 'weight', size: 1, label: 'oz' };
const lb: KnownUnit = { dimension: 'weight', size: 16, label: 'lb' };
const g: KnownUnit = { dimension: 'metricWeight', size: 1, label: 'g' };
const kg: KnownUnit = { dimension: 'metricWeight', size: 1000, label: 'kg' };
const ml: KnownUnit = { dimension: 'metricVolume', size: 1, label: 'ml' };
const litre: KnownUnit = { dimension: 'metricVolume', size: 1000, label: 'l' };

const UNITS = new Map<string, KnownUnit>(
  (
    [
      [tsp, ['tsp', 'teaspoon']],
      [tbsp, ['tbsp', 'tbs', 'tblsp', 'tablespoon']],
      [cup, ['cup', 'c']],
      [oz, ['oz', 'ounce']],
      [lb, ['lb', 'pound']],
      [g, ['g', 'gram']],
      [kg, ['kg', 'kilogram', 'kilo']],
      [ml, ['ml', 'milliliter', 'millilitre']],
      [litre, ['l', 'liter', 'litre']],
    ] as [KnownUnit, string[]][]
  ).flatMap(([unit, names]) => names.map((name): [string, KnownUnit] => [name, unit]))
);

const singular = (word: string): string => {
  let result = word;
  if (/(ss|us|is)$/.test(word) || word.length < 3) {
    result = word;
  } else if (/ies$/.test(word)) {
    result = `${word.slice(0, -3)}y`;
  } else if (/(oes|ches|shes|xes|sses|zes)$/.test(word)) {
    result = word.slice(0, -2);
  } else if (/(lea|loa|hal|cal)ves$/.test(word)) {
    result = `${word.slice(0, -3)}f`;
  } else if (/s$/.test(word)) {
    result = word.slice(0, -1);
  }
  // "cookies" and "cookie" must end up the same
  return result.replace(/ie$/, 'y');
};

/** "2 medium" peppers and "1" pepper are both just peppers. */
const COUNT_WORDS = new Set([
  'count',
  'each',
  'ea',
  'whole',
  'small',
  'medium',
  'large',
  'medium-large',
  'extra-large',
]);

const cleanUnit = (unit: string | null): string => {
  const trimmed = (unit ?? '').trim().replace(/\.$/, '');
  // Cooks write T for tablespoon and t for teaspoon
  if (trimmed === 'T') {
    return 'tbsp';
  }
  if (trimmed === 't') {
    return 'tsp';
  }
  const cleaned = trimmed.toLowerCase().split(/\s+/).map(singular).join(' ');
  return COUNT_WORDS.has(cleaned) ? '' : cleaned;
};

const knownUnit = (unit: string | null): KnownUnit | undefined => UNITS.get(cleanUnit(unit));

/** Amounts with the same key can be added together. */
export const unitKey = (unit: string | null): string => {
  const known = knownUnit(unit);
  return known ? `dimension:${known.dimension}` : `unit:${cleanUnit(unit)}`;
};

/** Removes floating point noise so that 1/3 + 1/3 + 1/3 is 1. */
const tidy = (value: number): number => Number(value.toFixed(9));

/** Adds two amounts, or returns null when their units do not combine. */
export const addAmounts = (a: ShoppingAmount, b: ShoppingAmount): ShoppingAmount | null => {
  if (unitKey(a.unit) !== unitKey(b.unit)) {
    return null;
  }

  const unitA = knownUnit(a.unit);
  const unitB = knownUnit(b.unit);
  if (!unitA || !unitB || unitA === unitB) {
    // "2 large" plus "1" is 3, not "3 large"
    const mixedSizes = cleanUnit(a.unit) === '' && a.unit !== b.unit;
    return { quantity: tidy(a.quantity + b.quantity), unit: mixedSizes ? null : a.unit };
  }

  const [larger, label] = unitA.size > unitB.size ? [unitA, a.unit] : [unitB, b.unit];
  const total = a.quantity * unitA.size + b.quantity * unitB.size;
  return { quantity: tidy(total / larger.size), unit: label };
};

/** Combines a list so that each kind of unit appears once. */
export const combineAmounts = (amounts: ShoppingAmount[]): ShoppingAmount[] =>
  amounts.reduce<ShoppingAmount[]>((combined, amount) => {
    for (const [index, existing] of combined.entries()) {
      const sum = addAmounts(existing, amount);
      if (sum) {
        combined[index] = sum;
        return combined;
      }
    }
    combined.push({ ...amount });
    return combined;
  }, []);

/** The amount to buy for a scaled ingredient. Ranges use their upper end. */
export const toShoppingAmount = (amount: RecipeAmount, scale: number): ShoppingAmount => ({
  quantity: tidy((amount.quantityMax ?? amount.quantity) * scale),
  unit: amount.unit,
});

/** Form of a name used to decide whether two names mean the same item. */
export const normalizeName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map(singular)
    .join(' ');

/**
 * Looser match for the "in inventory" hint: "olive oil" and "extra-virgin olive
 * oil" match, but "pepper" and "bell pepper" do not.
 */
export const looksLikeSameItem = (a: string, b: string): boolean => {
  const first = normalizeName(a);
  const second = normalizeName(b);
  if (!first || !second) {
    return false;
  }
  if (first === second) {
    return true;
  }

  const [shorter, longer] = [first.split(' '), second.split(' ')].sort(
    (x, y) => x.length - y.length
  ) as [string[], string[]];
  return (
    shorter.length >= 2 &&
    shorter.at(-1) === longer.at(-1) &&
    shorter.every((word) => longer.includes(word))
  );
};
