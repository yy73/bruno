import { useEffect, useMemo, useState } from 'react';
import { IconChevronRight, IconChevronDown, IconFolder } from '@tabler/icons';
import { t as __t } from 'i18n/t';
import { isItemAFolder } from 'utils/collections';
import { getRelativePath } from 'utils/common/path';

// Folder nodes of the collection tree, as collection-relative paths.
const buildNodes = (items, collectionPath) => {
  const nodes = [];
  (items || []).forEach((item) => {
    if (!isItemAFolder(item)) {
      return;
    }
    const path = getRelativePath(collectionPath, item.pathname);
    if (!path || path === '.') {
      return;
    }
    nodes.push({ name: item.name, path, children: buildNodes(item.items, collectionPath) });
  });
  return nodes;
};

// "a/b/c" -> ["a", "a/b"], the branches that must be open to show "a/b/c".
const ancestorsOf = (path) => {
  const parts = String(path || '').split('/').filter(Boolean);
  const ancestors = [];
  for (let i = 1; i < parts.length; i += 1) {
    ancestors.push(parts.slice(0, i).join('/'));
  }
  return ancestors;
};

/**
 * TargetFolderTree
 *
 * Single-select folder tree for the "Sync from project" target folder. The value
 * is the collection-relative path of a folder, or '' for the collection root.
 * Nodes come straight from the collection tree in the redux store, so it tracks
 * folder creation / rename / delete without being reopened.
 */
const TargetFolderTree = ({ items, collectionPath, value, onChange, dataTestId = 'target-folder-tree' }) => {
  const nodes = useMemo(() => buildNodes(items, collectionPath), [items, collectionPath]);
  const [expanded, setExpanded] = useState(() => new Set(ancestorsOf(value)));

  // Follow selections made elsewhere (saved binding, the text field below).
  useEffect(() => {
    const ancestors = ancestorsOf(value);
    if (!ancestors.length) {
      return;
    }
    setExpanded((prev) => {
      const missing = ancestors.filter((ancestor) => !prev.has(ancestor));
      return missing.length ? new Set([...prev, ...missing]) : prev;
    });
  }, [value]);

  const toggle = (path) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const renderNode = (node, depth) => {
    const isOpen = expanded.has(node.path);
    const hasChildren = node.children.length > 0;
    const isSelected = value === node.path;

    return (
      <div key={node.path} className="flex flex-col">
        <div
          className="flex items-center"
          style={{
            paddingLeft: depth * 14,
            borderRadius: 4,
            backgroundColor: isSelected ? 'var(--color-bg-secondary)' : 'transparent'
          }}
          data-testid={`${dataTestId}-row`}
          data-path={node.path}
          data-depth={depth}
        >
          {hasChildren ? (
            <button
              type="button"
              className="flex items-center justify-center"
              style={{ width: 18, height: 20, flexShrink: 0 }}
              onClick={() => toggle(node.path)}
              aria-label={isOpen ? __t('Collapse') : __t('Expand')}
              data-testid={`${dataTestId}-toggle`}
              data-path={node.path}
            >
              {isOpen ? <IconChevronDown size={12} strokeWidth={2} /> : <IconChevronRight size={12} strokeWidth={2} />}
            </button>
          ) : (
            <span style={{ width: 18, flexShrink: 0 }} />
          )}
          <button
            type="button"
            role="treeitem"
            aria-selected={isSelected}
            aria-expanded={hasChildren ? isOpen : undefined}
            className="flex items-center gap-1 flex-1 text-left"
            style={{ padding: '3px 4px', minWidth: 0, fontWeight: isSelected ? 600 : 400 }}
            onClick={() => onChange(node.path)}
            title={node.path}
            data-testid={`${dataTestId}-node`}
            data-path={node.path}
          >
            <IconFolder size={12} strokeWidth={1.5} style={{ flexShrink: 0, opacity: 0.7 }} />
            <span className="truncate">{node.name}</span>
          </button>
        </div>
        {hasChildren && isOpen ? node.children.map((child) => renderNode(child, depth + 1)) : null}
      </div>
    );
  };

  const rootSelected = !value;

  return (
    <div
      role="tree"
      className="text-xs"
      style={{
        border: '1px solid var(--color-border)',
        borderRadius: 4,
        maxHeight: 200,
        overflow: 'auto',
        padding: 4
      }}
      data-testid={dataTestId}
    >
      <div
        className="flex items-center"
        style={{ borderRadius: 4, backgroundColor: rootSelected ? 'var(--color-bg-secondary)' : 'transparent' }}
        data-testid={`${dataTestId}-row`}
        data-path=""
        data-depth={0}
      >
        <span style={{ width: 18, flexShrink: 0 }} />
        <button
          type="button"
          role="treeitem"
          aria-selected={rootSelected}
          className="flex items-center flex-1 text-left"
          style={{ padding: '3px 4px', fontWeight: rootSelected ? 600 : 400 }}
          onClick={() => onChange('')}
          data-testid={`${dataTestId}-node`}
          data-path=""
        >
          {__t('Collection root')}
        </button>
      </div>
      {nodes.map((node) => renderNode(node, 0))}
    </div>
  );
};

export default TargetFolderTree;
