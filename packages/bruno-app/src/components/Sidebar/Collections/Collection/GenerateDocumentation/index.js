import { t as __t } from 'i18n/t';
import React, { useCallback, useMemo, useState, Fragment } from 'react';
import { useSelector } from 'react-redux';
import { cloneDeep } from 'lodash';
import * as FileSaver from 'file-saver';
import jsyaml from 'js-yaml';
import jsesc from 'jsesc';
import toast from 'react-hot-toast';
import { IconBook, IconCheck, IconAlertTriangle, IconLoader2 } from '@tabler/icons';

import Modal from 'components/Modal';
import Portal from 'components/Portal';
import StyledWrapper from './StyledWrapper';
import CollectionVersionInfo from './CollectionVersionInfo';
import EnvironmentSelectionList from './EnvironmentSelectionList';
import Advanced from './Advanced';
import { useApp } from 'providers/App';
import useCollectionGitRemoteUrl from 'hooks/useCollectionGitRemoteUrl';
import { transformCollectionToSaveToExportAsFile, findCollectionByUid, areItemsLoading, sortItemsBySidebarOrder, getCollectionItemCounts, getCollectionVersion, getUniqueTagsFromItems } from 'utils/collections/index';
import { brunoToOpenCollection } from '@usebruno/converters';
import { generateApiDocsHtml, getApiDocsFileName, filterRequestItemsByTags } from '@usebruno/common';

const FEATURES = [
  'Standalone HTML file - no server required',
  'Interactive API playground',
  'Host on any static file server'
];

const CollectionNotFound = ({ onClose }) => (
  <Portal>
    <Modal size="md" title={__t("Generate Documentation")} confirmText={__t("Close")} handleConfirm={onClose} hideCancel>
      <StyledWrapper>
        <div className="flex items-center gap-2 text-warning">
          <IconAlertTriangle size={16} className="shrink-0" />
          <span>{__t("Collection not found. It may have been deleted or is no longer available.")}</span>
        </div>
      </StyledWrapper>
    </Modal>
  </Portal>
);

/* ---------------- Markdown 字段表：与 spec 同源（同 openapi-sync/BodyFieldDocs 的展开逻辑） ---------------- */

const mdEscapeCell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();

const mdNormalizeUrlPath = (urlStr) => {
  if (!urlStr) return '';
  return urlStr
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/\?.*$/, '')
    .replace(/\{([^}]+)\}/g, ':$1')
    .replace(/\/{2,}/g, '/')
    .replace(/\/$/, '');
};

const mdResolveSchemaRef = (spec, schema) => {
  if (!schema) return null;
  if (!schema.$ref) return schema;
  const name = schema.$ref.split('/').pop();
  return (spec.components && spec.components.schemas && spec.components.schemas[name]) || null;
};

const mdSchemaTypeLabel = (spec, schema) => {
  if (!schema) return '';
  if (schema.$ref) return schema.$ref.split('/').pop();
  if (schema.type === 'array') return `${mdSchemaTypeLabel(spec, schema.items) || 'object'}[]`;
  if (!schema.type) return schema.properties ? 'object' : '';
  return schema.format ? `${schema.type}(${schema.format})` : schema.type;
};

const mdFlattenSchemaRows = (spec, schema, prefix, depth, inheritedRequired, out) => {
  const resolved = mdResolveSchemaRef(spec, schema);
  if (!resolved || depth > 4) return out;
  const required = resolved.required || inheritedRequired || [];
  const props = resolved.properties || {};
  Object.keys(props).forEach((key) => {
    const raw = props[key];
    const child = mdResolveSchemaRef(spec, raw) || {};
    const name = prefix ? `${prefix}.${key}` : key;
    out.push({
      name,
      type: mdSchemaTypeLabel(spec, raw),
      required: required.includes(key),
      description: child.description || (raw && raw.description) || '',
      depth
    });
    if (child.properties) {
      mdFlattenSchemaRows(spec, child, name, depth + 1, child.required, out);
    } else if (child.type === 'array') {
      const item = mdResolveSchemaRef(spec, child.items);
      if (item && item.properties) mdFlattenSchemaRows(spec, item, `${name}[]`, depth + 1, item.required, out);
    }
  });
  return out;
};

const mdTable = (header, rows) => {
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  rows.forEach((r) => lines.push(`| ${r.map(mdEscapeCell).join(' | ')} |`));
  return lines.join('\n');
};

const mdFindSpecOperation = (spec, pathKey, method) => {
  const m = String(method).toLowerCase();
  const direct = spec.paths && spec.paths[pathKey] && spec.paths[pathKey][m];
  if (direct) return direct;
  for (const key of Object.keys(spec.paths || {})) {
    if (mdNormalizeUrlPath(key) === pathKey) {
      const op = spec.paths[key][m];
      if (op) return op;
    }
  }
  return null;
};

// 从 spec 拼一个接口的参数/请求体/响应字段表（无内容返回空串，走 docs 兜底）
const mdBuildSpecSection = (spec, pathKey, method) => {
  const op = mdFindSpecOperation(spec, pathKey, method);
  if (!op) return '';
  const sections = [];

  const params = (op.parameters || []).map((p) => [p.name, mdSchemaTypeLabel(spec, p.schema), p.required ? '是' : '', p.description || '']);
  if (params.length) {
    sections.push(`#### 参数\n\n${mdTable(['名称', '类型', '必填', '描述'], params)}`);
  }

  const content0 = op.requestBody && op.requestBody.content ? Object.values(op.requestBody.content)[0] : null;
  const bodyRows = content0 && content0.schema ? mdFlattenSchemaRows(spec, content0.schema, '', 0, null, []) : [];
  if (bodyRows.length) {
    const title = `#### 请求体${op.requestBody && op.requestBody.description ? ` — ${op.requestBody.description}` : ''}`;
    sections.push(`${title}\n\n${mdTable(['字段', '类型', '必填', '描述'], bodyRows.map((r) => ['　'.repeat(r.depth) + r.name, r.type, r.required ? '是' : '', r.description]))}`);
  }

  const resKey = Object.keys(op.responses || {}).find((k) => k.startsWith('2')) || Object.keys(op.responses || {})[0];
  const resObj = resKey ? op.responses[resKey] : null;
  const resContent = resObj && resObj.content ? Object.values(resObj.content)[0] : null;
  const resRows = resContent && resContent.schema ? mdFlattenSchemaRows(spec, resContent.schema, '', 0, null, []) : [];
  if (resRows.length) {
    const title = `#### 响应 ${resKey}${resObj && resObj.description ? ` — ${resObj.description}` : ''}`;
    sections.push(`${title}\n\n${mdTable(['字段', '类型', '必填', '描述'], resRows.map((r) => ['　'.repeat(r.depth) + r.name, r.type, r.required ? '是' : '', r.description]))}`);
  }

  return sections.join('\n\n').trim();
};

const GenerateDocumentation = ({ onClose, collectionUid }) => {
  const { version } = useApp();
  const collection = useSelector((state) =>
    findCollectionByUid(state.collections.collections, collectionUid)
  );

  const isLoading = useMemo(
    () => (collection ? areItemsLoading(collection) : false),
    [collection]
  );

  const currentVersion = getCollectionVersion(collection);

  const environments = useMemo(() => collection?.environments || [], [collection?.environments]);

  // Track *selected* environments, starting empty, so nothing is included by default.
  const [selectedEnvUidsSet, setSelectedEnvUidsSet] = useState(() => new Set());
  const selectedEnvUids = useMemo(
    () => environments.filter((env) => selectedEnvUidsSet.has(env.uid)).map((env) => env.uid),
    [environments, selectedEnvUidsSet]
  );

  const toggleEnv = useCallback((uid) => {
    setSelectedEnvUidsSet((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });
  }, []);

  const toggleAllEnvs = useCallback(
    (selectAll) => setSelectedEnvUidsSet(selectAll ? new Set(environments.map((env) => env.uid)) : new Set()),
    [environments]
  );

  const availableTags = useMemo(
    () => getUniqueTagsFromItems(collection?.items || [], { includeDrafts: false }),
    [collection?.items]
  );
  const [filterByTags, setFilterByTags] = useState(false);
  const [docTags, setDocTags] = useState({ include: [], exclude: [] });
  const [includeGitLink, setIncludeGitLink] = useState(true);

  // 导出格式：html（原有）/ markdown（新增，支持逐接口勾选）
  const [exportFormat, setExportFormat] = useState('html');
  // null = 全选默认态；一旦勾过任何项就物化为显式 Set
  const [selectedUids, setSelectedUids] = useState(null);

  // 展平集合树里的全部 http 请求（直接用 items 数组序 = 侧栏真实顺序，不重排），
  // 记录所属文件夹路径
  const flattenRequests = (items, folder = '') => {
    const out = [];
    for (const item of items) {
      if (item.type === 'folder') {
        const sub = flattenRequests(item.items || [], folder ? `${folder} / ${item.name}` : item.name);
        out.push(...sub);
      } else {
        out.push({
          uid: item.uid,
          name: item.name,
          method: item.request?.method || '',
          url: item.request?.url || '',
          docs: typeof (item.request?.docs ?? item.docs) === 'string' ? (item.request?.docs ?? item.docs) : ''
        });
      }
    }
    return out;
  };

  const allUids = useMemo(
    () => flattenRequests(collection?.items || []).map((r) => r.uid),
    [collection?.items]
  );
  const effectiveSelected = useMemo(() => selectedUids ?? new Set(allUids), [selectedUids, allUids]);
  const selectedCount = effectiveSelected.size;

  const toggleRequest = useCallback((uid) => {
    setSelectedUids((prev) => {
      const base = prev ?? new Set(allUids);
      const next = new Set(base);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }, [allUids]);

  const setGroupSelection = useCallback((uids, selectAll) => {
    setSelectedUids((prev) => {
      const next = new Set(prev ?? new Set(allUids));
      uids.forEach((uid) => (selectAll ? next.add(uid) : next.delete(uid)));
      return next;
    });
  }, [allUids]);

  // 收集一个 folder 子树里被勾选的请求（按树序），用于 markdown 输出
  const collectSelectedFromTree = (items, path, selected, out) => {
    for (const item of items) {
      if (item.type === 'folder') {
        collectSelectedFromTree(item.items || [], path ? `${path} / ${item.name}` : item.name, selected, out);
      } else if (selected.has(item.uid)) {
        const docs = typeof (item.request?.docs ?? item.docs) === 'string' ? (item.request?.docs ?? item.docs) : '';
        out.push({
          path,
          name: item.name,
          method: item.request?.method || '',
          url: item.request?.url || '',
          docs
        });
      }
    }
    return out;
  };

  const buildMarkdownDoc = useCallback((spec) => {
    const lines = [];
    let index = 0;
    let specHits = 0;
    lines.push(`# ${collection.name} 接口文档`, '');
    lines.push(`> 版本：${currentVersion || '未设置'} · 导出时间：${new Date().toLocaleString()} · 共 ${selectedCount} 个接口`, '');
    const reqs = collectSelectedFromTree(collection?.items || [], '', effectiveSelected, []);
    let lastPath = null;
    for (const r of reqs) {
      if (r.path !== lastPath) {
        lines.push(`## ${r.path || '未分组'}`, '');
        lastPath = r.path;
      }
      index += 1;
      lines.push(`### ${index}. ${r.name}`, '');
      if (r.method || r.url) {
        lines.push('`' + (r.method || 'GET') + '`' + (r.url ? ' `' + r.url + '`' : ''), '');
      }
      const specSection = spec ? mdBuildSpecSection(spec, mdNormalizeUrlPath(r.url), r.method || 'GET') : '';
      if (specSection) {
        lines.push(specSection, '');
        specHits += 1;
        continue;
      }
      // spec 里没这个接口（未同步/mock 等）→ 退回 docs 块
      const docs = r.docs.replace(/<!--\s*bruno-sync:docs:(start|end)\s*-->\n?/g, '').trim();
      if (docs) lines.push(docs, '');
      else lines.push('> 无字段文档（未同步或无返回体）', '');
    }
    if (spec) {
      lines.push('---', '', `> 字段数据源：OpenAPI 规范（${specHits}/${index} 个接口命中，其余用请求文档兑底）`);
    }
    return lines.join('\n');
  }, [collection?.name, collection?.items, currentVersion, effectiveSelected, selectedCount]);

  const activeTags = useMemo(
    () => (filterByTags ? docTags : { include: [], exclude: [] }),
    [filterByTags, docTags]
  );

  const { folderCount, requestCount } = useMemo(
    () => getCollectionItemCounts(
      filterRequestItemsByTags(sortItemsBySidebarOrder(collection?.items || []), activeTags.include, activeTags.exclude)
    ),
    [collection?.items, activeTags]
  );

  const { gitCollectionUrl, isResolved: gitUrlLoaded } = useCollectionGitRemoteUrl(collection?.pathname);
  const hasGitUrl = gitUrlLoaded && Boolean(gitCollectionUrl);

  const handleGenerate = useCallback(async () => {
    try {
      if (exportFormat === 'markdown') {
        // 字段表与 spec 同源：读集合的 OpenAPI 规范（BodyFieldDocs/检查更新用的是同一份数据）
        let spec = null;
        try {
          const specResult = await window.ipcRenderer.invoke('renderer:read-openapi-spec', {
            collectionPath: collection.pathname
          });
          if (!specResult?.error && specResult?.content) {
            spec = JSON.parse(specResult.content);
            if (!spec || !spec.paths) spec = null;
          }
        } catch (e) {
          console.warn('[Export MD] read spec failed, falling back to request docs:', e);
        }
        const mdContent = buildMarkdownDoc(spec);
        const mdName = `${collection.name}-接口文档.md`;
        FileSaver.saveAs(new Blob([mdContent], { type: 'text/markdown;charset=utf-8' }), mdName);
        toast.success(__t("Documentation generated successfully"));
        onClose();
        return;
      }

      const collectionCopy = cloneDeep(collection);

      // Match the sidebar's ordering (folders then requests, by seq, at every depth)
      // so the generated docs read in the same order as the collection tree.
      collectionCopy.items = sortItemsBySidebarOrder(collectionCopy.items);

      collectionCopy.environments = (collectionCopy.environments || []).filter((env) => selectedEnvUidsSet.has(env.uid));

      const transformedCollection = transformCollectionToSaveToExportAsFile(collectionCopy);

      const htmlContent = generateApiDocsHtml(
        transformedCollection,
        {
          tags: activeTags,
          gitCollectionUrl: includeGitLink ? gitCollectionUrl : undefined,
          collectionVersion: currentVersion,
          exportedAt: new Date().toISOString(),
          exportedUsing: version ? `Bruno/${version}` : 'Bruno'
        },
        { brunoToOpenCollection, dumpYaml: jsyaml.dump, escapeString: jsesc }
      );

      const fileName = getApiDocsFileName(collection.name);
      FileSaver.saveAs(new Blob([htmlContent], { type: 'text/html' }), fileName);

      toast.success(__t("Documentation generated successfully"));
      onClose();
    } catch (error) {
      console.error('Error generating documentation:', error);
      toast.error(__t("Failed to generate documentation"));
    }
  }, [collection, version, onClose, currentVersion, selectedEnvUidsSet, activeTags, includeGitLink, gitCollectionUrl, exportFormat, buildMarkdownDoc]);

  // 勾选树：直接按侧栏同款顺序（items 数组序）递归渲染，folder 可勾选子树
  const renderTreeItems = (items, depth) => {
    if (!Array.isArray(items)) return null;
    return items.map((item) => {
      if (item.type === 'folder') {
        const subItems = item.items || [];
        const subUids = flattenRequests(subItems).map((r) => r.uid);
        const allChecked = subUids.length > 0 && subUids.every((uid) => effectiveSelected.has(uid));
        const someChecked = !allChecked && subUids.some((uid) => effectiveSelected.has(uid));
        return (
          <div key={item.uid} className="req-tree-branch" style={{ paddingLeft: depth * 14 }}>
            <div className="req-group-header">
              <input
                type="checkbox"
                className="env-checkbox"
                checked={allChecked}
                ref={(el) => { if (el) el.indeterminate = someChecked; }}
                onChange={() => setGroupSelection(subUids, !allChecked)}
              />
              <span className="req-group-name">{item.name}</span>
              <span className="env-section-count">{subUids.length}</span>
            </div>
            {renderTreeItems(subItems, depth + 1)}
          </div>
        );
      }
      return (
        <label key={item.uid} className="env-row req-row" style={{ paddingLeft: depth * 14 + 20 }}>
          <input
            type="checkbox"
            className="env-checkbox"
            checked={effectiveSelected.has(item.uid)}
            onChange={() => toggleRequest(item.uid)}
          />
          <span className="req-method">{item.request?.method || '—'}</span>
          <span className="req-name">{item.name}</span>
        </label>
      );
    });
  };

  if (!collection) {
    return <CollectionNotFound onClose={onClose} />;
  }

  return (
    <Portal>
      <Modal
        size="md"
        title={__t("Generate Documentation")}
        confirmText={isLoading ? '加载中…' : '生成'}
        cancelText={__t("Cancel")}
        handleConfirm={isLoading ? undefined : handleGenerate}
        handleCancel={onClose}
        confirmDisabled={isLoading || (exportFormat === 'markdown' ? selectedCount === 0 : (includeGitLink && !gitUrlLoaded))}
      >
        <StyledWrapper>
          {isLoading ? (
            <div className="flex items-center justify-center gap-3 py-8">
              <IconLoader2 size={20} className="animate-spin" aria-hidden="true" />
              <span>{__t("Loading collection...")}</span>
            </div>
          ) : (
            <div className="content">
              <h3 className="title flex items-center gap-2 mt-2 font-medium">
                <IconBook size={18} aria-hidden="true" />
                <span>{exportFormat === 'markdown' ? 'Markdown 接口文档' : __t("Interactive API Documentation")}</span>
              </h3>
              <p className="description mb-4">
                {exportFormat === 'markdown'
                  ? '按勾选的接口生成 Markdown 字段文档（请求体/响应字段表格），适合发给前端对接或贴入 wiki。'
                  : __t("Generate a standalone HTML file that can be hosted anywhere or shared with your team.")}
              </p>

              {exportFormat === 'html' && (
                <ul className="features flex flex-col list-none gap-2 p-0 mb-4">
                  {FEATURES.map((feature) => (
                    <li key={feature} className="flex items-center gap-2.5">
                      <IconCheck size={16} className="check-icon flex-shrink-0" aria-hidden="true" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="config-card mb-4">
                <CollectionVersionInfo name={collection.name} version={currentVersion} folderCount={folderCount} requestCount={requestCount} environmentCount={environments.length} />

                <div className="card-divider" />
                <div className="env-section">
                  <div className="env-section-header">
                    <span className="env-section-title">{__t("Export Format")}</span>
                    <div className="format-options">
                      <label className="format-option">
                        <input type="radio" name="doc-export-format" checked={exportFormat === 'html'} onChange={() => setExportFormat('html')} className="env-checkbox" />
                        <span>HTML</span>
                      </label>
                      <label className="format-option">
                        <input type="radio" name="doc-export-format" checked={exportFormat === 'markdown'} onChange={() => setExportFormat('markdown')} className="env-checkbox" />
                        <span>Markdown</span>
                      </label>
                    </div>
                  </div>
                </div>

                {exportFormat === 'markdown' && (
                  <Fragment>
                    <div className="card-divider" />
                    <div className="env-section req-section">
                      <div className="env-section-header">
                        <span className="env-section-title">
                          {"要导出的接口"}
                          <span className="env-section-count">{selectedCount}/{allUids.length}</span>
                        </span>
                        <div className="env-select-all">
                          <button type="button" className="req-action-btn" onClick={() => setGroupSelection(allUids, true)}>{__t("Select All")}</button>
                          <button type="button" className="req-action-btn" onClick={() => setGroupSelection(allUids, false)}>{__t("Clear")}</button>
                        </div>
                      </div>
                      <div className="req-scroll">
                        {renderTreeItems(collection?.items || [], 0)}
                      </div>
                    </div>
                  </Fragment>
                )}

                {environments.length > 0 && (
                  <Fragment>
                    <div className="card-divider" />
                    <div className="env-section">
                      <EnvironmentSelectionList
                        title={__t("Environments To Include")}
                        environments={environments}
                        selectedUids={selectedEnvUids}
                        onToggle={toggleEnv}
                        onToggleAll={toggleAllEnvs}
                      />
                    </div>
                  </Fragment>
                )}

                {exportFormat === 'html' && (
                  <Fragment>
                    <div className="card-divider" />
                    <Advanced
                      filterByTags={filterByTags}
                      onFilterModeChange={setFilterByTags}
                      tags={docTags}
                      availableTags={availableTags}
                      onTagsChange={setDocTags}
                      includeGitLink={includeGitLink}
                      onGitLinkToggle={() => setIncludeGitLink((prev) => !prev)}
                      hasGitUrl={hasGitUrl}
                    />
                  </Fragment>
                )}
              </div>

              {exportFormat === 'html' && (
                <p className="note m-0">{__t("The generated file loads Bruno's JavaScript and CSS files from a CDN, which requires an internet connection.")}</p>
              )}
            </div>
          )}
        </StyledWrapper>
      </Modal>
    </Portal>
  );
};

export default GenerateDocumentation;
