/**
 * Helpers to display collection/global environments as a collapsible tree.
 *
 * Environments are stored on disk as flat files (`collection/environments/*.yml`) and
 * the data model has no grouping field. To make long lists easier to navigate we derive
 * a *virtual* hierarchy from the environment name, splitting on a delimiter (default `-`).
 *
 * Example: `工单-workflow-dev` => 工单 > workflow > dev (the last segment is the env leaf).
 *
 * These helpers are pure functions so they can be unit tested without React.
 */

export const ENV_NAME_DELIMITER = '-';

// Internal separator used to build a stable unique key per path. `\u0000` cannot
// appear in an environment name in practice, so it won't collide with real labels.
const KEY_SEP = '\u0000';

const pathKey = (path) => path.join(KEY_SEP);

/**
 * Split an environment name into hierarchy segments.
 * - Drops empty segments (consecutive / leading / trailing delimiters).
 * - Falls back to the raw name as a single segment when nothing usable remains
 *   or when the name does not contain the delimiter.
 */
export const splitEnvName = (name, delimiter = ENV_NAME_DELIMITER) => {
  const raw = typeof name === 'string' ? name : '';
  if (!raw || !delimiter) return [raw];
  const parts = raw
    .split(delimiter)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return [raw];
  return parts;
};

/**
 * Build a tree from a flat list of environments.
 *
 * Node shape:
 *   {
 *     key,            // unique string key derived from the full path
 *     label,          // display label for this segment
 *     path,           // array of segments from root to this node
 *     depth,          // 0-based depth (root-level nodes are depth 0)
 *     env,            // environment object when a name ends exactly at this path
 *     children,       // child nodes
 *     envCount        // number of environments in this subtree (for group counters)
 *   }
 *
 * Ordering is stable and follows first appearance in the input list.
 */
export const buildEnvironmentTree = (environments = [], { delimiter = ENV_NAME_DELIMITER, groups = [], assignments = {} } = {}) => {
  const root = { children: [] };
  const index = new Map();

  // Create/reuse a node for a given path of segments. Returns the node.
  const ensureNode = (label, depth, parentPath, siblings) => {
    const path = [...parentPath, label];
    const key = pathKey(path);
    let node = index.get(key);
    if (!node) {
      node = { key, label, path, depth, env: undefined, children: [], envCount: 0, declaredGroup: false };
      index.set(key, node);
      siblings.push(node);
    }
    return node;
  };

  // Explicitly declared (possibly empty) groups are inserted first so they keep a
  // stable position and survive even when they contain no environment yet.
  (Array.isArray(groups) ? groups : []).forEach((group) => {
    const parts = (Array.isArray(group) ? group : String(group || '').split('/'))
      .map((segment) => String(segment).trim())
      .filter(Boolean);
    let parentPath = [];
    let siblings = root.children;
    parts.forEach((label, i) => {
      const node = ensureNode(label, i, parentPath, siblings);
      node.declaredGroup = true;
      parentPath = node.path;
      siblings = node.children;
    });
  });

  // Environments can be explicitly assigned to a group path (recorded in the groups
  // manifest) so that renaming a group no longer forces the environment names to change.
  // When an assignment exists we place the env under that path and show the full name.
  const normalizedAssignments = {};
  if (assignments && typeof assignments === 'object') {
    Object.keys(assignments).forEach((name) => {
      const assignedPath = normalizeGroupPath(assignments[name]);
      if (assignedPath.length > 0) {
        normalizedAssignments[name] = assignedPath;
      }
    });
  }

  (environments || []).forEach((env) => {
    if (!env) return;

    const assignedParentPath = normalizedAssignments[env.name];
    if (assignedParentPath) {
      let parentPath = [];
      let siblings = root.children;
      assignedParentPath.forEach((label, i) => {
        const node = ensureNode(label, i, parentPath, siblings);
        node.envCount += 1;
        parentPath = node.path;
        siblings = node.children;
      });
      const leaf = ensureNode(env.name, assignedParentPath.length, parentPath, siblings);
      leaf.envCount += 1;
      leaf.env = env;
      return;
    }

    const parts = splitEnvName(env.name, delimiter);
    let parentPath = [];
    let siblings = root.children;

    parts.forEach((label, i) => {
      const node = ensureNode(label, i, parentPath, siblings);
      node.envCount += 1;
      if (i === parts.length - 1) {
        node.env = env;
      }
      parentPath = node.path;
      siblings = node.children;
    });
  });

  return root.children;
};

/**
 * Whether a node has any real environment anywhere in its subtree.
 */
export const subtreeHasEnvironments = (node) => {
  if (!node) return false;
  if (node.env) return true;
  return (node.children || []).some(subtreeHasEnvironments);
};

/**
 * Collect every environment in a node's subtree (including the node itself).
 */
export const collectSubtreeEnvironments = (node) => {
  const out = [];
  const walk = (current) => {
    if (!current) return;
    if (current.env) out.push(current.env);
    (current.children || []).forEach(walk);
  };
  walk(node);
  return out;
};

/**
 * Normalize a declared-group path into an array of segments.
 */
export const normalizeGroupPath = (group) =>
  (Array.isArray(group) ? group : String(group || '').split('/')).map((segment) => String(segment).trim()).filter(Boolean);

/**
 * Whether `path` (array) starts with `prefix` (array).
 */
export const pathStartsWith = (path, prefix) => {
  if (!Array.isArray(path) || !Array.isArray(prefix) || prefix.length > path.length) return false;
  return prefix.every((segment, i) => path[i] === segment);
};

/**
 * Filter a tree by a search query on the environment name.
 * Keeps every ancestor of a matching environment and prunes empty branches.
 */
export const filterEnvironmentTree = (nodes, query) => {
  const list = nodes || [];
  const q = (query || '').trim().toLowerCase();
  if (!q) return list;

  const walk = (current) => {
    const result = [];
    current.forEach((node) => {
      const matchingChildren = walk(node.children);
      const selfMatches = Boolean(node.env && typeof node.env.name === 'string' && node.env.name.toLowerCase().includes(q));

      if (selfMatches || matchingChildren.length > 0) {
        result.push({ ...node, children: selfMatches && matchingChildren.length === 0 ? [] : matchingChildren });
      }
    });
    return result;
  };

  return walk(list);
};

/**
 * Flatten a tree into the ordered list of currently visible `{ node, depth }` entries.
 * A group node is always emitted; its children are only emitted when its key is expanded.
 * When `expandedKeys` is null/undefined every group is treated as expanded.
 */
export const flattenEnvironmentTree = (nodes, expandedKeys) => {
  const out = [];
  const isExpanded = (key) => !expandedKeys || expandedKeys.has(key);

  const walk = (list, depth) => {
    (list || []).forEach((node) => {
      out.push({ node, depth });
      if (node.children.length > 0 && isExpanded(node.key)) {
        walk(node.children, depth + 1);
      }
    });
  };

  walk(nodes, 0);
  return out;
};

/**
 * Collect every group (branch) key in the tree, so callers can default to "all expanded".
 */
export const collectGroupKeys = (nodes) => {
  const keys = [];
  const walk = (list) => {
    (list || []).forEach((node) => {
      if (node.children.length > 0) {
        keys.push(node.key);
        walk(node.children);
      }
    });
  };
  walk(nodes);
  return keys;
};

/**
 * Keys of every ancestor group of the leaf that represents `name`.
 * Used to auto-expand the path to the currently active environment.
 */
export const ancestorsOfEnvName = (name, delimiter = ENV_NAME_DELIMITER) => {
  const parts = splitEnvName(name, delimiter);
  const keys = [];
  for (let i = 1; i < parts.length; i++) {
    keys.push(pathKey(parts.slice(0, i)));
  }
  return keys;
};
