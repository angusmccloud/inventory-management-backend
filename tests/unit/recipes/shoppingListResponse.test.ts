import { toShoppingListResponse } from '../../../src/lib/shoppingListResponse';
import { ShoppingListItem } from '../../../src/types/shoppingList';

it('removes retry bookkeeping without changing the stored item', () => {
  const item = { name: 'Rice', recipes: [], appliedRequests: ['x'] } as unknown as ShoppingListItem;
  expect(toShoppingListResponse(item)).toEqual({ name: 'Rice', recipes: [] });
  expect(item.appliedRequests).toEqual(['x']);
});
