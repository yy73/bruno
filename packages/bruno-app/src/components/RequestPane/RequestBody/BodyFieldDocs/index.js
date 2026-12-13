import { t as __t } from 'i18n/t';
import React, { useEffect, useMemo, useState } from 'react';
import get from 'lodash/get';
import StyledWrapper from './StyledWrapper';

/**
 * 从集合的 OpenAPI 规范里读出「请求参数 / 请求体字段 / 响应字段」的名称、类型、必填与描述。
 * 数据来源：同步时保存的 spec（renderer:read-openapi-spec）。只读展示，不影响请求内容。
 */

// `{{baseUrl}}/api/users/:id?x=1` -> `/api/users/{id}`
const toSpecPath = (url) => {
  if (!url) return '';
  let p = String(url).trim();
  p = p.replace(/\{\{[^}]*\}\}/g, '');
  p = p.split('?')[0].split('#')[0];
  p = p.replace(/^[a-z]+:\/\/[^/]+/i, '');
  p = p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  if (!p.startsWith('/')) p = `/${p}`;
  return p.replace(/\/+$/, '') || '/';
};

const specCache = new Map();

const resolveRef = (spec, schema) => {
  if (!schema) return null;
  if (!schema.$ref) return schema;
  const name = schema.$ref.split('/').pop();
  return get(spec, ['components', 'schemas', name], null);
};

const typeLabel = (spec, schema) => {
  if (!schema) return '';
  if (schema.$ref) return schema.$ref.split('/').pop();
  if (schema.type === 'array') return `${typeLabel(spec, schema.items) || 'object'}[]`;
  if (!schema.type) return schema.properties ? 'object' : '';
  return schema.format ? `${schema.type}(${schema.format})` : schema.type;
};

const flattenSchema = (spec, schema, prefix, depth, inheritedRequired, out) => {
  const resolved = resolveRef(spec, schema);
  if (!resolved || depth > 4) return out;
  const required = resolved.required || inheritedRequired || [];
  const props = resolved.properties || {};
  Object.keys(props).forEach((key) => {
    const raw = props[key];
    const child = resolveRef(spec, raw) || {};
    const name = prefix ? `${prefix}.${key}` : key;
    out.push({
      name,
      type: typeLabel(spec, raw),
      required: required.includes(key),
      description: child.description || raw?.description || '',
      depth
    });
    if (child.properties) {
      flattenSchema(spec, child, name, depth + 1, child.required, out);
    } else if (child.type === 'array') {
      const item = resolveRef(spec, child.items);
      if (item?.properties) flattenSchema(spec, item, `${name}[]`, depth + 1, item.required, out);
    }
  });
  return out;
};

const FieldTable = ({ rows, emptyLabel }) => {
  if (!rows.length) {
    return <div className="text-xs opacity-60 py-1">{emptyLabel}</div>;
  }
  return (
    <table className="w-full text-xs" data-testid="body-field-docs-table">
      <thead>
        <tr className="text-left opacity-60">
          <th className="font-normal py-1 pr-2">{__t('Name')}</th>
          <th className="font-normal py-1 pr-2">{__t('Type')}</th>
          <th className="font-normal py-1 pr-2">{__t('Required')}</th>
          <th className="font-normal py-1">{__t('Description')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, idx) => (
          <tr key={`${row.name}-${idx}`} className="align-top">
            <td className="py-1 pr-2 font-mono" style={{ paddingLeft: row.depth ? row.depth * 14 : 0 }}>
              {row.name}
            </td>
            <td className="py-1 pr-2 opacity-80">{row.type}</td>
            <td className="py-1 pr-2 opacity-80">{row.required ? __t('Yes') : ''}</td>
            <td className="py-1 opacity-90">{row.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

const BodyFieldDocs = ({ item, collection, height }) => {
  const [spec, setSpec] = useState(null);
  const [error, setError] = useState(null);

  const collectionPath = collection?.pathname;
  const method = (get(item, 'request.method') || 'GET').toUpperCase();
  const url = get(item, 'request.url') || '';

  useEffect(() => {
    let cancelled = false;
    if (!collectionPath || !window?.ipcRenderer?.invoke) {
      setError(__t('OpenAPI sync is not configured for this collection'));
      return () => {};
    }
    const load = async () => {
      try {
        if (specCache.has(collectionPath)) {
          setSpec(specCache.get(collectionPath));
          return;
        }
        const res = await window.ipcRenderer.invoke('renderer:read-openapi-spec', { collectionPath });
        if (cancelled) return;
        if (!res || res.error || !res.content) {
          setError(__t('OpenAPI sync is not configured for this collection'));
          return;
        }
        const parsed = JSON.parse(res.content);
        specCache.set(collectionPath, parsed);
        setSpec(parsed);
      } catch (e) {
        if (!cancelled) setError(e.message || String(e));
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [collectionPath]);

  const view = useMemo(() => {
    if (!spec) return null;
    const path = toSpecPath(url);
    const op = get(spec, ['paths', path, method.toLowerCase()], null);
    if (!op) return { notFound: path };
    const parameters = (op.parameters || []).map((p) => ({
      name: p.name,
      type: typeLabel(spec, p.schema),
      required: Boolean(p.required),
      description: p.description || '',
      depth: 0,
      location: p.in
    }));
    const bodySchemas = Object.values(get(op, 'requestBody.content', {}) || {});
    const bodySchema = bodySchemas[0]?.schema;
    const bodyRows = bodySchema ? flattenSchema(spec, bodySchema, '', 0, null, []) : [];
    const responseKey = Object.keys(op.responses || {}).find((k) => k.startsWith('2')) || Object.keys(op.responses || {})[0];
    const response = responseKey ? op.responses[responseKey] : null;
    const responseSchema = Object.values(get(response, 'content', {}) || {})[0]?.schema;
    const responseRows = responseSchema ? flattenSchema(spec, responseSchema, '', 0, null, []) : [];
    return {
      path,
      summary: op.summary,
      parameters,
      bodyDescription: op.requestBody?.description || '',
      bodyRows,
      responseKey,
      responseDescription: response?.description || '',
      responseRows
    };
  }, [spec, url, method]);

  if (error) {
    return (
      <StyledWrapper className="text-xs opacity-70 py-2" data-testid="body-field-docs">
        {error}
      </StyledWrapper>
    );
  }
  if (!spec || !view) {
    return (
      <StyledWrapper className="text-xs opacity-60 py-2" data-testid="body-field-docs">
        {__t('Loading...')}
      </StyledWrapper>
    );
  }
  if (view.notFound) {
    return (
      <StyledWrapper className="text-xs opacity-70 py-2" data-testid="body-field-docs">
        {__t('No spec entry for this request')}（{method} {view.notFound}）
      </StyledWrapper>
    );
  }

  return (
    <StyledWrapper
      className="text-xs"
      data-testid="body-field-docs"
      style={height != null ? { height, maxHeight: 'none', flexShrink: 0 } : undefined}
    >
      {view.summary && <div className="font-medium mb-1">{view.summary}</div>}

      <div className="mb-2">
        <div className="opacity-60 mb-0.5">{__t('Parameters')}</div>
        <FieldTable rows={view.parameters} emptyLabel={__t('No parameters')} />
      </div>

      <div className="mb-2">
        <div className="opacity-60 mb-0.5">
          {__t('Request body')}
          {view.bodyDescription ? ` — ${view.bodyDescription}` : ''}
        </div>
        <FieldTable rows={view.bodyRows} emptyLabel={__t('No request body')} />
      </div>

      <div>
        <div className="opacity-60 mb-0.5">
          {__t('Response')} {view.responseKey || ''}
          {view.responseDescription ? ` — ${view.responseDescription}` : ''}
        </div>
        <FieldTable rows={view.responseRows} emptyLabel="—" />
      </div>
    </StyledWrapper>
  );
};

export default BodyFieldDocs;
