import reducer, { addTab, restoreTabs, closeTabs, setSidebarRevealRequest } from 'providers/ReduxStore/slices/tabs';
import { getApiSpecTabUid } from 'utils/api-specs';

const COLLECTION_UID = 'col-1';
const PETSTORE_PATH = '/workspace/petstore.yaml';
const ORDERS_PATH = '/workspace/orders.yaml';
const OTHER_COLLECTION_UID = 'col-2';

const openApiSpecTab = (state, pathname, tabName, collectionUid = COLLECTION_UID) => reducer(state, addTab({
  uid: getApiSpecTabUid(collectionUid, pathname),
  collectionUid,
  type: 'api-spec',
  apiSpecPathname: pathname,
  tabName
}));

const openRequestTab = (state, uid, { preview } = {}) => reducer(state, addTab({
  uid,
  collectionUid: COLLECTION_UID,
  type: 'http-request',
  pathname: `/workspace/collections/demo/${uid}.bru`,
  ...(preview !== undefined ? { preview } : {})
}));

const makeCollection = () => ({
  uid: COLLECTION_UID,
  pathname: '/workspace/collections/demo'
});

describe('API spec tabs', () => {
  it('opens a second spec alongside the first instead of replacing it', () => {
    let state = openApiSpecTab(undefined, PETSTORE_PATH, 'petstore.yaml');
    state = openApiSpecTab(state, ORDERS_PATH, 'orders.yaml');

    expect(state.tabs).toHaveLength(2);
    expect(state.tabs.map((tab) => tab.apiSpecPathname)).toEqual([PETSTORE_PATH, ORDERS_PATH]);
    expect(state.activeTabUid).toBe(getApiSpecTabUid(COLLECTION_UID, ORDERS_PATH));
  });

  it('goes back to the tab a spec already has instead of opening it twice', () => {
    let state = openApiSpecTab(undefined, PETSTORE_PATH, 'petstore.yaml');
    state = openApiSpecTab(state, ORDERS_PATH, 'orders.yaml');
    state = openApiSpecTab(state, PETSTORE_PATH, 'petstore.yaml');

    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabUid).toBe(getApiSpecTabUid(COLLECTION_UID, PETSTORE_PATH));
  });

  it('opens the spec as a permanent tab, so opening another one does not replace it', () => {
    const state = openApiSpecTab(undefined, PETSTORE_PATH, 'petstore.yaml');

    expect(state.tabs[0].preview).toBe(false);
  });

  it('gives each workspace its own tab for a spec the two workspaces share', () => {
    let state = openApiSpecTab(undefined, PETSTORE_PATH, 'petstore.yaml');
    state = openApiSpecTab(state, PETSTORE_PATH, 'petstore.yaml', OTHER_COLLECTION_UID);

    expect(state.tabs).toHaveLength(2);
    expect(state.tabs.map((tab) => tab.collectionUid)).toEqual([COLLECTION_UID, OTHER_COLLECTION_UID]);
    expect(state.activeTabUid).toBe(getApiSpecTabUid(OTHER_COLLECTION_UID, PETSTORE_PATH));
  });

  it('closes a spec tab without touching the other one', () => {
    let state = openApiSpecTab(undefined, PETSTORE_PATH, 'petstore.yaml');
    state = openApiSpecTab(state, ORDERS_PATH, 'orders.yaml');

    state = reducer(state, closeTabs({ tabUids: [getApiSpecTabUid(COLLECTION_UID, PETSTORE_PATH)] }));

    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].apiSpecPathname).toBe(ORDERS_PATH);
  });

  it('opens a new tab for a non-preview request instead of replacing the preview tab', () => {
    let state = openRequestTab(undefined, 'req-1');
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].preview).toBe(true);

    // 「+ 新建请求」走 preview:false，必须新开一个，而不是顶掉刚才的预览 tab
    state = openRequestTab(state, 'req-new', { preview: false });

    expect(state.tabs).toHaveLength(2);
    expect(state.tabs.map((tab) => tab.uid)).toEqual(['req-1', 'req-new']);
    expect(state.activeTabUid).toBe('req-new');
  });

  it('still reuses the preview tab when the incoming request is also a preview', () => {
    let state = openRequestTab(undefined, 'req-1');
    state = openRequestTab(state, 'req-2');

    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].uid).toBe('req-2');
    expect(state.activeTabUid).toBe('req-2');
  });

  it('records a sidebar reveal request so a repeat request is distinguishable', () => {
    let state = reducer(undefined, setSidebarRevealRequest({ uid: 'req-1', requestedAt: 100 }));
    expect(state.sidebarRevealRequest).toEqual({ uid: 'req-1', requestedAt: 100 });

    state = reducer(state, setSidebarRevealRequest({ uid: 'req-1', requestedAt: 200 }));
    expect(state.sidebarRevealRequest).toEqual({ uid: 'req-1', requestedAt: 200 });
  });
});
