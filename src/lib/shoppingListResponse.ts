import { ShoppingListItem } from '../types/shoppingList';

/** Removes the bookkeeping that makes recipe adds safe to retry. It is never sent to clients. */
export const toShoppingListResponse = <T extends ShoppingListItem>(
  item: T
): Omit<T, 'appliedRequests'> => {
  const response: T = { ...item };
  delete response.appliedRequests;
  return response;
};
