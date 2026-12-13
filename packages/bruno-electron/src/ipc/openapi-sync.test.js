const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRequest } = require('@usebruno/filestore');

process.env.NODE_ENV = 'test';
const {
  mergeJsonValues,
  mergeSpecIntoRequest,
  findRequestFilesOnDisk,
  requestFilePathFor,
  createUndoJournal,
  compareRequestFields,
  jsonLeafTypes,
  jsonValueType
} = require('./openapi-sync')._test;

const bruFile = (name, method, url) => `meta {
  name: ${name}
  type: http
  seq: 1
}

${method.toLowerCase()} {
  url: ${url}
  body: none
  auth: none
}
`;

const specItem = (name, { method = 'GET', url = '{{baseUrl}}/users/:id' } = {}) => ({
  name,
  request: { method, url, params: [], headers: [], body: { mode: 'none' }, auth: { mode: 'none' } }
});

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-sync-test-'));

describe('mergeSpecIntoRequest — request name follows the spec unless the user renamed it', () => {
  const existing = { name: '我的接口', request: { method: 'GET', url: '{{baseUrl}}/users/:id', params: [], headers: [], body: { mode: 'none' }, auth: { mode: 'none' } } };

  it('takes the spec name when the request still carries the previous spec name', () => {
    const merged = mergeSpecIntoRequest(existing, specItem('获取用户'), {
      previousSpecItem: { name: '我的接口', request: existing.request }
    });

    expect(merged.name).toBe('获取用户');
  });

  it('keeps the user name when it differs from the previous spec name', () => {
    const merged = mergeSpecIntoRequest(existing, specItem('获取用户'), {
      previousSpecItem: { name: '我的接口（改名了）', request: existing.request }
    });

    expect(merged.name).toBe('我的接口');
  });

  it('follows the spec on a first sync (no previous spec item)', () => {
    const merged = mergeSpecIntoRequest(existing, specItem('获取用户'));

    expect(merged.name).toBe('获取用户');
  });

  it('follows the spec name in reset mode as well', () => {
    const merged = mergeSpecIntoRequest(existing, specItem('获取用户'), {
      fullReset: true,
      previousSpecItem: { name: '我的接口', request: existing.request }
    });

    expect(merged.name).toBe('获取用户');
  });
});

describe('findRequestFilesOnDisk — every copy of the same endpoint', () => {
  it('returns all files holding the same METHOD + path', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'a.bru'), bruFile('复制-1', 'GET', '{{baseUrl}}/users/:id'));
    fs.writeFileSync(path.join(dir, 'b.bru'), bruFile('复制-2', 'GET', '{{baseUrl}}/users/:id'));
    fs.writeFileSync(path.join(dir, 'c.bru'), bruFile('别的', 'POST', '{{baseUrl}}/users/:id'));

    const found = findRequestFilesOnDisk(dir, 'GET', '/users/:id');

    expect(found.map((entry) => path.basename(entry.filePath)).sort()).toEqual(['a.bru', 'b.bru']);
  });
});

describe('requestFilePathFor — never overwrite another endpoint', () => {
  it('reuses the file that already holds this endpoint', () => {
    const dir = tmpDir();
    const file = path.join(dir, '获取用户.bru');
    fs.writeFileSync(file, bruFile('获取用户', 'GET', '{{baseUrl}}/users/:id'));

    expect(requestFilePathFor(dir, '获取用户', 'bru', 'GET', '/users/:id')).toBe(file);
  });

  it('writes a new file when the name is taken by a different endpoint', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, '同名.bru'), bruFile('同名', 'POST', '{{baseUrl}}/orders'));

    const chosen = requestFilePathFor(dir, '同名', 'bru', 'GET', '/users/:id');

    expect(chosen).toBe(path.join(dir, '同名 (GET).bru'));
    // the other endpoint's file is still there, untouched
    expect(fs.existsSync(path.join(dir, '同名.bru'))).toBe(true);
  });

  it('keeps counting up until it finds a free name', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, '同名.bru'), bruFile('同名', 'POST', '{{baseUrl}}/orders'));
    fs.writeFileSync(path.join(dir, '同名 (GET).bru'), bruFile('同名', 'PUT', '{{baseUrl}}/orders/:id'));

    expect(requestFilePathFor(dir, '同名', 'bru', 'GET', '/users/:id')).toBe(path.join(dir, '同名 (GET 2).bru'));
  });
});

describe('createUndoJournal — rollback of a cancelled sync', () => {
  it('restores overwritten files, removes created ones and undoes moves', () => {
    const dir = tmpDir();
    const overwritten = path.join(dir, 'overwritten.bru');
    const created = path.join(dir, 'created.bru');
    const movedFrom = path.join(dir, 'moved.bru');
    const movedTo = path.join(dir, 'sub', 'moved.bru');
    fs.writeFileSync(overwritten, 'old content');
    fs.writeFileSync(movedFrom, 'moved content');
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });

    const journal = createUndoJournal();
    journal.beforeWrite(overwritten);
    fs.writeFileSync(overwritten, 'new content');
    journal.beforeWrite(created);
    fs.writeFileSync(created, 'created content');
    journal.beforeDelete(path.join(dir, 'deleted.bru') + '.missing');
    journal.beforeMove(movedFrom, movedTo);
    fs.renameSync(movedFrom, movedTo);

    const undone = journal.rollback();

    expect(undone).toBe(3);
    expect(fs.readFileSync(overwritten, 'utf8')).toBe('old content');
    expect(fs.existsSync(created)).toBe(false);
    expect(fs.existsSync(movedTo)).toBe(false);
    expect(fs.readFileSync(movedFrom, 'utf8')).toBe('moved content');
  });

  it('restores a deleted file', () => {
    const dir = tmpDir();
    const deleted = path.join(dir, 'deleted.bru');
    fs.writeFileSync(deleted, 'keep me');

    const journal = createUndoJournal();
    journal.beforeDelete(deleted);
    fs.unlinkSync(deleted);
    expect(fs.existsSync(deleted)).toBe(false);

    journal.rollback();

    expect(fs.readFileSync(deleted, 'utf8')).toBe('keep me');
  });
});


describe('jsonLeafTypes / jsonValueType', () => {
  it('types every node, arrays through their first element', () => {
    const types = jsonLeafTypes({ name: 'x', age: 0, tags: ['a'], address: { city: 'c' }, missing: null });

    expect(Object.fromEntries(types)).toEqual({
      name: 'string',
      age: 'number',
      tags: 'array',
      'tags[]': 'string',
      address: 'object',
      'address.city': 'string',
      missing: 'null'
    });
  });

  it('distinguishes scalar kinds and null', () => {
    expect(jsonValueType('a')).toBe('string');
    expect(jsonValueType(1)).toBe('number');
    expect(jsonValueType(true)).toBe('boolean');
    expect(jsonValueType(null)).toBe('null');
    expect(jsonValueType([])).toBe('array');
    expect(jsonValueType({})).toBe('object');
  });
});

describe('compareRequestFields — request body field types', () => {
  const jsonRequest = (body) => ({
    params: [],
    headers: [],
    auth: { mode: 'none' },
    body: { mode: 'json', json: JSON.stringify(body) }
  });

  it('flags a field whose type changed even though its key did not', () => {
    const { hasDiff, changes } = compareRequestFields(
      jsonRequest({ name: 'string', email_address: 'string' }),
      jsonRequest({ name: 'string', email_address: 0 })
    );

    expect(hasDiff).toBe(true);
    expect(changes.join(', ')).toContain('body field types: email_address');
  });

  it('flags a nested field type change', () => {
    const { hasDiff, changes } = compareRequestFields(
      jsonRequest({ address: { city: 'string', zipCode: 'string' } }),
      jsonRequest({ address: { city: 'string', zipCode: 0 } })
    );

    expect(hasDiff).toBe(true);
    expect(changes.join(', ')).toContain('address.zipCode');
  });

  it('reports an array element type change (the merge swaps per element)', () => {
    const { hasDiff, changes } = compareRequestFields(jsonRequest({ tags: ['a'] }), jsonRequest({ tags: [0] }));

    expect(hasDiff).toBe(true);
    expect(changes.join(', ')).toContain('tags[]');
  });

  it('treats a null example as unknown type, in both directions', () => {
    expect(compareRequestFields(jsonRequest({ size: null }), jsonRequest({ size: 0 })).hasDiff).toBe(false);
    expect(compareRequestFields(jsonRequest({ size: 0 }), jsonRequest({ size: null })).hasDiff).toBe(false);
  });

  it('does not flag a value change that keeps the type', () => {
    const { hasDiff } = compareRequestFields(
      jsonRequest({ name: 'string' }),
      jsonRequest({ name: '张三' })
    );

    expect(hasDiff).toBe(false);
  });

  it('flags a type difference between the spec and the collection request', () => {
    const { hasDiff, changes } = compareRequestFields(
      jsonRequest({ email_address: 'string' }),
      jsonRequest({ email_address: 42 }),
      { keptBySync: true }
    );

    expect(hasDiff).toBe(true);
    expect(changes.join(', ')).toContain('body field types: email_address');
  });
});


describe('null example + declared schema type', () => {
  // declaredBody shape comes from declaredSchemaNode(spec, [schema]); build it directly.
  const declaredBody = {
    spec: {},
    schemas: [
      {
        type: 'object',
        properties: {
          size: { type: 'integer' },
          label: { type: 'string' },
          flag: { type: 'boolean' },
          anything: {}
        }
      }
    ]
  };

  const jsonRequest = (body) => ({
    params: [],
    headers: [],
    auth: { mode: 'none' },
    body: { mode: 'json', json: JSON.stringify(body) }
  });

  it('treats a null example as the type the schema declares', () => {
    const { hasDiff } = compareRequestFields(
      jsonRequest({ size: null, label: null, flag: null }),
      jsonRequest({ size: 0, label: '', flag: false }),
      { declaredBody }
    );

    expect(hasDiff).toBe(false);
  });

  it('flags a scalar that does not match the declared type', () => {
    const { hasDiff, changes } = compareRequestFields(
      jsonRequest({ size: null }),
      jsonRequest({ size: '' }),
      { declaredBody }
    );

    expect(hasDiff).toBe(true);
    expect(changes.join(', ')).toContain('body field types: size');
  });

  it('still skips fields the schema leaves untyped', () => {
    const { hasDiff } = compareRequestFields(
      jsonRequest({ anything: null }),
      jsonRequest({ anything: 'whatever' }),
      { declaredBody }
    );

    expect(hasDiff).toBe(false);
  });
});


describe('mergeJsonValues — null example with a declared scalar type', () => {
  const declaredFor = () => ({
    spec: {},
    schemas: [{ type: 'object', properties: { size: { type: 'integer' }, label: { type: 'string' } } }]
  });

  it('replaces a mismatched scalar with the schema type default', () => {
    const merged = mergeJsonValues({ size: '' }, { size: null }, true, declaredFor('size'));

    expect(merged).toEqual({ size: 0 });
  });

  it('keeps a value that already matches the declared type', () => {
    const merged = mergeJsonValues({ size: 42 }, { size: null }, true, declaredFor('size'));

    expect(merged).toEqual({ size: 42 });
  });
});
