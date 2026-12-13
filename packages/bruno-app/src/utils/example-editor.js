import { findCollectionByUid, findItemInCollection } from 'utils/collections';

export const findItemForExampleEditor = (state, collectionUid, itemUid) => {
  const collection = findCollectionByUid(state.collections, collectionUid);

  if (!collection) {
    return null;
  }

  return findItemInCollection(collection, itemUid);
};
