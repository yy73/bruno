import {
  doesRequestMatchSearchText,
  doesFolderHaveItemsMatchSearchText,
  doesCollectionHaveItemsMatchingSearchText
} from './search';

const createRequest = (name, props = {}) => ({
  uid: name,
  name,
  type: 'http-request',
  request: {},
  ...props
});

const createFolder = (name, items = []) => ({
  uid: name,
  name,
  type: 'folder',
  items
});

describe('whether a request matches the search text', () => {
  it('matches request names case-insensitively', () => {
    expect(doesRequestMatchSearchText(createRequest('GetUser'), 'user')).toBe(true);
    expect(doesRequestMatchSearchText(createRequest('GetUser'), 'xyz')).toBe(false);
  });

  it('matches the request URL, not just the name', () => {
    const request = createRequest('故障工单趋势 (GET)', {
      request: { url: '{{baseUrl}}/flow/report/v2/faultOrderTrend' }
    });

    expect(doesRequestMatchSearchText(request, '/flow/report/v2/faultOrderTrend')).toBe(true);
    expect(doesRequestMatchSearchText(request, 'faultordertrend')).toBe(true);
    expect(doesRequestMatchSearchText(request, '/flow/report')).toBe(true);
    expect(doesRequestMatchSearchText(request, '/flow/unknown')).toBe(false);
  });

  it('requires every whitespace-separated term to match name or URL', () => {
    const request = createRequest('故障工单趋势 (GET)', {
      request: { url: '{{baseUrl}}/flow/report/v2/faultOrderTrend' }
    });

    expect(doesRequestMatchSearchText(request, '故障工单 /flow/report')).toBe(true);
    expect(doesRequestMatchSearchText(request, '故障工单 /flow/unknown')).toBe(false);
  });

  it('treats an empty search text as a match', () => {
    expect(doesRequestMatchSearchText(createRequest('GetUser'), '')).toBe(true);
    expect(doesRequestMatchSearchText(createRequest('GetUser'), '   ')).toBe(true);
  });

  it('safely ignores a missing or non-string URL', () => {
    const withoutUrl = createRequest('health');
    const nonStringUrl = createRequest('weird', { request: { url: { nested: true } } });

    expect(() => doesRequestMatchSearchText(withoutUrl, 'health')).not.toThrow();
    expect(doesRequestMatchSearchText(withoutUrl, 'health')).toBe(true);
    expect(doesRequestMatchSearchText(nonStringUrl, 'weird')).toBe(true);
  });
});

describe('whether a folder contains a matching request', () => {
  it('matches requests nested inside folders', () => {
    const folder = createFolder('root', [
      createFolder('subfolder', [createRequest('login')]),
      createRequest('health')
    ]);

    expect(doesFolderHaveItemsMatchSearchText(folder, 'login')).toBeTruthy();
    expect(doesFolderHaveItemsMatchSearchText(folder, 'zzz')).toBeFalsy();
  });

  it('matches requests by URL inside folders', () => {
    const folder = createFolder('root', [
      createRequest('login', { request: { url: '{{baseUrl}}/auth/login' } })
    ]);

    expect(doesFolderHaveItemsMatchSearchText(folder, '/auth/login')).toBeTruthy();
  });

  it('ignores transient requests', () => {
    const folder = createFolder('root', [
      createRequest('login', { isTransient: true })
    ]);

    expect(doesFolderHaveItemsMatchSearchText(folder, 'login')).toBeFalsy();
  });
});

describe('whether a collection contains a matching request', () => {
  it('matches requests anywhere in the collection tree', () => {
    const collection = {
      items: [
        createFolder('folder', [createRequest('deep-login')]),
        createRequest('health')
      ]
    };

    expect(doesCollectionHaveItemsMatchingSearchText(collection, 'login')).toBeTruthy();
    expect(doesCollectionHaveItemsMatchingSearchText(collection, 'zzz')).toBeFalsy();
  });

  it('matches requests by URL anywhere in the collection tree', () => {
    const collection = {
      items: [
        createFolder('folder', [createRequest('趋势', { request: { url: '/flow/report/v2/faultOrderTrend' } })])
      ]
    };

    expect(doesCollectionHaveItemsMatchingSearchText(collection, 'faultordertrend')).toBeTruthy();
  });
});
