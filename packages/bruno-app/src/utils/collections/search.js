import { flattenItems, isItemARequest } from './index';
import filter from 'lodash/filter';
import find from 'lodash/find';

const toSearchableText = (value) => (typeof value === 'string' ? value.toLowerCase() : '');

/**
 * Builds the haystack a request is matched against while searching the sidebar.
 * Covers both the request name and its URL path, so users can find a request by
 * either `故障工单趋势 (GET)` or `/flow/report/v2/faultOrderTrend`.
 */
export const getRequestSearchableText = (request) =>
  [toSearchableText(request?.name), toSearchableText(request?.request?.url)].join('\n');

/**
 * Every whitespace-separated term must be present in the request name or URL.
 * This mirrors the Ctrl+K global search and lets `故障工单 /flow/report` match.
 */
export const doesRequestMatchSearchText = (request, searchText = '') => {
  const terms = String(searchText ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (!terms.length) {
    return true;
  }

  const haystack = getRequestSearchableText(request);
  return terms.every((term) => haystack.includes(term));
};

export const doesFolderHaveItemsMatchSearchText = (item, searchText = '') => {
  let flattenedItems = flattenItems(item.items);
  let requestItems = filter(flattenedItems, (item) => isItemARequest(item) && !item.isTransient);

  return find(requestItems, (request) => doesRequestMatchSearchText(request, searchText));
};

export const doesCollectionHaveItemsMatchingSearchText = (collection, searchText = '') => {
  let flattenedItems = flattenItems(collection.items);
  let requestItems = filter(flattenedItems, (item) => isItemARequest(item) && !item.isTransient);

  return find(requestItems, (request) => doesRequestMatchSearchText(request, searchText));
};
