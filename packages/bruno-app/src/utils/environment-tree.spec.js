import {
  ENV_NAME_DELIMITER,
  splitEnvName,
  buildEnvironmentTree,
  filterEnvironmentTree,
  flattenEnvironmentTree,
  collectGroupKeys,
  ancestorsOfEnvName,
  subtreeHasEnvironments,
  collectSubtreeEnvironments,
  normalizeGroupPath,
  pathStartsWith
} from './environment-tree';

const env = (uid, name) => ({ uid, name, variables: [] });

describe('environment-tree', () => {
  describe('splitEnvName', () => {
    it('uses the hyphen as the default delimiter', () => {
      expect(ENV_NAME_DELIMITER).toBe('-');
      expect(splitEnvName('工单-workflow-dev')).toEqual(['工单', 'workflow', 'dev']);
    });

    it('returns a single segment when there is no delimiter', () => {
      expect(splitEnvName('Development')).toEqual(['Development']);
    });

    it('drops empty segments from consecutive/leading/trailing delimiters', () => {
      expect(splitEnvName('-a--b-')).toEqual(['a', 'b']);
    });

    it('falls back to the raw name when only delimiters are present', () => {
      expect(splitEnvName('---')).toEqual(['---']);
    });

    it('returns a single empty segment for blank input', () => {
      expect(splitEnvName('')).toEqual(['']);
      expect(splitEnvName(undefined)).toEqual(['']);
    });
  });

  describe('buildEnvironmentTree', () => {
    it('nests a multi-level name into group > group > leaf', () => {
      const tree = buildEnvironmentTree([env('1', '工单-workflow-dev')]);
      expect(tree).toHaveLength(1);
      expect(tree[0].label).toBe('工单');
      expect(tree[0].env).toBeUndefined();
      expect(tree[0].children[0].label).toBe('workflow');
      expect(tree[0].children[0].children[0].label).toBe('dev');
      expect(tree[0].children[0].children[0].env).toEqual(env('1', '工单-workflow-dev'));
      expect(tree[0].envCount).toBe(1);
    });

    it('groups siblings that share a prefix and keeps first-appearance order', () => {
      const tree = buildEnvironmentTree([
        env('1', '工单-workflow-dev'),
        env('2', '工单-workflow-test'),
        env('3', '工单-user-dev')
      ]);
      expect(tree).toHaveLength(1);
      expect(tree[0].children.map((n) => n.label)).toEqual(['workflow', 'user']);
      expect(tree[0].children[0].children.map((n) => n.label)).toEqual(['dev', 'test']);
      expect(tree[0].envCount).toBe(3);
    });

    it('renders names without a delimiter as top-level leaves', () => {
      const tree = buildEnvironmentTree([env('1', 'Development'), env('2', 'Production')]);
      expect(tree.map((n) => n.label)).toEqual(['Development', 'Production']);
      expect(tree.every((n) => n.env && n.children.length === 0)).toBe(true);
    });

    it('supports a node that is both an environment and a group parent', () => {
      const tree = buildEnvironmentTree([env('1', '工单'), env('2', '工单-workflow-dev')]);
      expect(tree).toHaveLength(1);
      expect(tree[0].label).toBe('工单');
      expect(tree[0].env).toEqual(env('1', '工单'));
      expect(tree[0].children[0].label).toBe('workflow');
    });

    it('separates same-labelled groups that live under different parents', () => {
      const tree = buildEnvironmentTree([env('1', 'a-x-dev'), env('2', 'b-x-dev')]);
      expect(tree.map((n) => n.label)).toEqual(['a', 'b']);
      expect(tree[0].children[0].key).not.toBe(tree[1].children[0].key);
    });

    it('ignores falsy entries', () => {
      expect(buildEnvironmentTree([null, undefined, env('1', 'a-b')])).toHaveLength(1);
    });
  });

  describe('filterEnvironmentTree', () => {
    const tree = buildEnvironmentTree([
      env('1', '工单-workflow-dev'),
      env('2', '工单-user-test'),
      env('3', 'Other-dev')
    ]);

    it('returns the tree unchanged for an empty query', () => {
      expect(filterEnvironmentTree(tree, '  ')).toBe(tree);
    });

    it('keeps matching leaves and their ancestors, pruning empty branches', () => {
      const filtered = filterEnvironmentTree(tree, 'user');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].label).toBe('工单');
      expect(filtered[0].children.map((n) => n.label)).toEqual(['user']);
      expect(filtered[0].children[0].children.map((n) => n.label)).toEqual(['test']);
    });

    it('matches case-insensitively against the full environment name', () => {
      const filtered = filterEnvironmentTree(tree, 'WORKFLOW');
      expect(filtered[0].children.map((n) => n.label)).toEqual(['workflow']);
    });

    it('returns nothing when there is no match', () => {
      expect(filterEnvironmentTree(tree, 'zzz')).toEqual([]);
    });
  });

  describe('flattenEnvironmentTree', () => {
    const tree = buildEnvironmentTree([env('1', 'a-b-dev'), env('2', 'a-b-test'), env('3', 'c-d')]);

    it('expands everything when expandedKeys is null', () => {
      const flat = flattenEnvironmentTree(tree, null).map(({ node }) => node.label);
      expect(flat).toEqual(['a', 'b', 'dev', 'test', 'c', 'd']);
    });

    it('hides children of collapsed groups', () => {
      const expanded = new Set(collectGroupKeys(tree)); // default: everything expanded
      expanded.delete(tree[0].children[0].key); // collapse "b" under "a"
      const flat = flattenEnvironmentTree(tree, expanded).map(({ node }) => node.label);
      expect(flat).toEqual(['a', 'b', 'c', 'd']);
    });

    it('reports correct depth for nested entries', () => {
      const flat = flattenEnvironmentTree(tree, null);
      const devEntry = flat.find(({ node }) => node.label === 'dev');
      expect(devEntry.depth).toBe(2);
    });
  });


  describe('declared groups', () => {
    it('keeps an empty declared group even without environments', () => {
      const tree = buildEnvironmentTree([], { groups: [['工单']] });
      expect(tree).toHaveLength(1);
      expect(tree[0].label).toBe('工单');
      expect(tree[0].declaredGroup).toBe(true);
      expect(tree[0].env).toBeUndefined();
      expect(tree[0].envCount).toBe(0);
    });

    it('merges a declared nested group with name-derived nodes', () => {
      const tree = buildEnvironmentTree([env('1', '工单-workflow-dev')], { groups: [['工单', 'workflow'], ['工单', 'user']] });
      expect(tree).toHaveLength(1);
      const workflow = tree[0].children.find((n) => n.label === 'workflow');
      const user = tree[0].children.find((n) => n.label === 'user');
      expect(workflow.envCount).toBe(1);
      expect(user.envCount).toBe(0);
      expect(user.env).toBeUndefined();
    });
  });

  describe('group helpers', () => {
    it('subtreeHasEnvironments / collectSubtreeEnvironments', () => {
      const tree = buildEnvironmentTree([env('1', 'a-b-dev')], { groups: [['a', 'empty']] });
      const a = tree[0];
      const empty = a.children.find((n) => n.label === 'empty');
      expect(subtreeHasEnvironments(a)).toBe(true);
      expect(subtreeHasEnvironments(empty)).toBe(false);
      expect(collectSubtreeEnvironments(a).map((e) => e.uid)).toEqual(['1']);
    });

    it('normalizeGroupPath accepts arrays or slash strings', () => {
      expect(normalizeGroupPath(['a', 'b'])).toEqual(['a', 'b']);
      expect(normalizeGroupPath('a/b')).toEqual(['a', 'b']);
      expect(normalizeGroupPath('')).toEqual([]);
    });

    it('pathStartsWith', () => {
      expect(pathStartsWith(['a', 'b', 'c'], ['a', 'b'])).toBe(true);
      expect(pathStartsWith(['a', 'b'], ['a', 'b', 'c'])).toBe(false);
      expect(pathStartsWith(['a', 'b'], [])).toBe(true);
    });
  });

  describe('collectGroupKeys', () => {
    it('returns every branch key', () => {
      const tree = buildEnvironmentTree([env('1', 'a-b-dev'), env('2', 'c-d')]);
      const keys = collectGroupKeys(tree);
      const labels = [];
      const index = new Map();
      const walk = (nodes) =>
        nodes.forEach((n) => {
          index.set(n.key, n.label);
          walk(n.children);
        });
      walk(tree);
      keys.forEach((k) => labels.push(index.get(k)));
      expect(labels).toEqual(['a', 'b', 'c']);
    });
  });

  describe('ancestorsOfEnvName', () => {
    it('returns the ancestor group keys but not the leaf', () => {
      const tree = buildEnvironmentTree([env('1', 'a-b-dev')]);
      const aKey = tree[0].key;
      const bKey = tree[0].children[0].key;
      expect(ancestorsOfEnvName('a-b-dev')).toEqual([aKey, bKey]);
    });

    it('returns no ancestors for a single-segment name', () => {
      expect(ancestorsOfEnvName('Development')).toEqual([]);
    });
  });

  describe('assignments (group rename keeps env names)', () => {
    it('places an assigned env under its group path without splitting the name', () => {
      const tree = buildEnvironmentTree([env('1', '天翼云-dev')], {
        groups: [['天翼云2']],
        assignments: { '天翼云-dev': ['天翼云2'] }
      });
      expect(tree.map((n) => n.label)).toEqual(['天翼云2']);
      const group = tree[0];
      expect(group.envCount).toBe(1);
      expect(group.children.map((n) => n.label)).toEqual(['天翼云-dev']);
      expect(group.children[0].env.name).toBe('天翼云-dev');
    });

    it('supports nested assigned paths', () => {
      const tree = buildEnvironmentTree([env('1', 'a-b-dev')], {
        groups: [['A'], ['A', 'B']],
        assignments: { 'a-b-dev': ['A', 'B'] }
      });
      expect(tree[0].label).toBe('A');
      expect(tree[0].children[0].label).toBe('B');
      expect(tree[0].children[0].children[0].env.name).toBe('a-b-dev');
      expect(tree[0].children[0].children[0].label).toBe('a-b-dev');
    });

    it('falls back to name-derived placement when no assignment exists', () => {
      const tree = buildEnvironmentTree([env('1', 'a-b-dev')], { groups: [] });
      expect(tree[0].label).toBe('a');
      expect(tree[0].children[0].label).toBe('b');
    });
  });
});
