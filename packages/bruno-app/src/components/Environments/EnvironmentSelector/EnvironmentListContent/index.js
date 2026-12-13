import { t as __t } from 'i18n/t';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconPlus, IconDownload, IconSettings, IconChevronRight, IconChevronDown } from '@tabler/icons';
import ToolHint from 'components/ToolHint';
import ColorBadge from 'components/ColorBadge';
import SearchInput from 'components/SearchInput';
import {
  buildEnvironmentTree,
  filterEnvironmentTree,
  flattenEnvironmentTree,
  collectGroupKeys,
  ancestorsOfEnvName
} from 'utils/environment-tree';

const INDENT_PX = 14;

const EnvironmentListContent = ({
  environments,
  groups,
  assignments,
  activeEnvironmentUid,
  description,
  onEnvironmentSelect,
  onSettingsClick,
  onCreateClick,
  onImportClick,
  searchText,
  setSearchText
}) => {
  const searchInputRef = useRef(null);
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (searchText) {
        e.stopPropagation();
        setSearchText('');
      }
      searchInputRef.current?.blur();
    }
  };

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (document.activeElement === searchInputRef.current) {
        return;
      }

      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }

      // Ignore modifier keys and non-printable keys (except Backspace)
      if ((e.key.length !== 1 && e.key !== 'Backspace') || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (searchInputRef.current) {
        searchInputRef.current.focus();
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      document.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, []);

  const tree = useMemo(
    () => buildEnvironmentTree(environments || [], { groups: groups || [], assignments: assignments || {} }),
    [environments, groups, assignments]
  );

  const trimmedSearchText = searchText?.trim()?.toLowerCase() || '';

  const filteredTree = useMemo(() => {
    if (!trimmedSearchText) return tree;
    return filterEnvironmentTree(tree, trimmedSearchText);
  }, [tree, trimmedSearchText]);

  // Default every group to expanded, and always reveal the path to the active environment.
  useEffect(() => {
    const keys = new Set(collectGroupKeys(tree));
    const activeEnv = (environments || []).find((env) => env.uid === activeEnvironmentUid);
    if (activeEnv?.name) {
      ancestorsOfEnvName(activeEnv.name).forEach((key) => keys.add(key));
    }
    setExpandedKeys(keys);
  }, [tree, environments, activeEnvironmentUid]);

  const visibleRows = useMemo(
    () => flattenEnvironmentTree(filteredTree, trimmedSearchText ? null : expandedKeys),
    [filteredTree, trimmedSearchText, expandedKeys]
  );

  const toggleGroup = (key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const hasAnyVisible = visibleRows.length > 0;

  return (
    <div>
      {environments && environments.length > 0 ? (
        <>
          <div className="environment-list">
            <div className="env-list-search">
              <SearchInput
                ref={searchInputRef}
                placeholder={__t("Search environments...")}
                searchText={searchText}
                setSearchText={setSearchText}
                onKeyDown={handleKeyDown}
                className="w-full h-[30px] !px-0"
                leftIconClassName="!pl-2"
                data-testid="env-search-input"
                autoFocus={false}
                inputClassName="h-[30px] text-xs"
                iconSize={13}
              />
            </div>
            <div
              className={`dropdown-item no-environment ${!activeEnvironmentUid ? 'dropdown-item-active' : ''}`}
              onClick={() => onEnvironmentSelect(null)}
              data-testid="env-no-environment-item"
            >
              <span className="w-2 shrink-0" />
              <span>{__t("No Environment")}</span>
            </div>
            <ToolHint
              tooltipId="environment-name-tooltip"
              place="right"
              positionStrategy="fixed"
              tooltipStyle={{
                maxWidth: '200px',
                wordWrap: 'break-word'
              }}
              delayShow={1000}
            >
              <div>
                {!hasAnyVisible && trimmedSearchText ? (
                  <div className="text-center text-xs opacity-50 py-2 italic" data-testid="env-no-results">{__t("No results found")}</div>
                ) : (
                  visibleRows.map(({ node, depth }) => {
                    const isGroup = node.children.length > 0;
                    const isExpanded = trimmedSearchText ? true : expandedKeys.has(node.key);
                    const indentStyle = { paddingLeft: `${8 + depth * INDENT_PX}px` };

                    // Leaf environment (no nested groups) - keep the original simple row.
                    if (!isGroup && node.env) {
                      const env = node.env;
                      return (
                        <div
                          key={node.key}
                          className={`dropdown-item ${env.uid === activeEnvironmentUid ? 'dropdown-item-active' : ''}`}
                          onClick={() => onEnvironmentSelect(env)}
                          data-tooltip-id="environment-name-tooltip"
                          data-tooltip-content={env.name}
                          data-tooltip-hidden={env.name?.length < 90}
                          data-testid="env-list-item"
                          style={indentStyle}
                        >
                          <ColorBadge color={env.color} size={8} />
                          <span className="max-w-100% truncate no-wrap">{env.name}</span>
                        </div>
                      );
                    }

                    // Group row. When the node is also an environment, its label selects
                    // that environment while the chevron still expands/collapses children.
                    const isEnvNode = Boolean(node.env);
                    return (
                      <div
                        key={node.key}
                        className={`dropdown-item env-group-item ${isEnvNode && node.env.uid === activeEnvironmentUid ? 'dropdown-item-active' : ''}`}
                        data-testid="env-group-item"
                        style={indentStyle}
                        onClick={() => (isEnvNode ? onEnvironmentSelect(node.env) : toggleGroup(node.key))}
                        data-tooltip-id="environment-name-tooltip"
                        data-tooltip-content={node.env ? node.env.name : node.path.join(' / ')}
                        data-tooltip-hidden={!node.env}
                      >
                        <button
                          type="button"
                          className="env-group-chevron shrink-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleGroup(node.key);
                          }}
                          aria-label={isExpanded ? __t("Collapse") : __t("Expand")}
                        >
                          {isExpanded ? <IconChevronDown size={14} strokeWidth={1.5} /> : <IconChevronRight size={14} strokeWidth={1.5} />}
                        </button>
                        {isEnvNode && <ColorBadge color={node.env.color} size={8} />}
                        <span className="env-group-label max-w-100% truncate no-wrap" title={node.path.join(' / ')}>
                          {node.label}
                        </span>
                        <span className="env-group-count">{node.envCount}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </ToolHint>
            <div className="dropdown-item configure-button">
              <button onClick={onSettingsClick} id="configure-env" data-testid="configure-env">
                <IconSettings size={16} strokeWidth={1.5} />
                <span>{__t("Configure")}</span>
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="empty-state">
          <h3>{__t("Ready to get started?")}</h3>
          <p>{description}</p>
          <div className="space-y-2">
            <button onClick={onCreateClick} id="create-env" data-testid="create-env">
              <IconPlus size={16} strokeWidth={1.5} />{__t("Create")}</button>
            <button onClick={onImportClick} id="import-env" data-testid="empty-state-import-env-btn">
              <IconDownload size={16} strokeWidth={1.5} />{__t("Import")}</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default EnvironmentListContent;
