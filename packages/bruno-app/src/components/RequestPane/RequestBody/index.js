import { t as __t } from 'i18n/t';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import get from 'lodash/get';
import CodeEditor from 'components/CodeEditor';
import FormUrlEncodedParams from 'components/RequestPane/FormUrlEncodedParams';
import MultipartFormParams from 'components/RequestPane/MultipartFormParams';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from 'providers/Theme';
import { updateRequestBody } from 'providers/ReduxStore/slices/collections';
import { sendRequest, saveRequest } from 'providers/ReduxStore/slices/collections/actions';
import StyledWrapper from './StyledWrapper';
import FileBody from '../FileBody/index';
import BodyFieldDocs from './BodyFieldDocs/index';
import { usePersistedState } from 'hooks/usePersistedState';
import { REQUEST_BODY_EDITOR_CLASS } from 'utils/common/constants';

const MIN_FIELD_DOCS_HEIGHT = 80;
const MIN_EDITOR_HEIGHT = 160;
const FALLBACK_FIELD_DOCS_HEIGHT = 240;
// The field-docs panel is a global UI preference (spans tabs/collections and survives restarts),
// so it is stored in localStorage under a fixed key rather than the per-tab persistence scope.
const FIELD_DOCS_HEIGHT_STORAGE_KEY = 'bruno.request-body-field-docs-height';
const readPersistedDocsHeight = () => {
  try {
    const raw = window.localStorage.getItem(FIELD_DOCS_HEIGHT_STORAGE_KEY);
    if (raw === null) return null;
    const value = parseInt(raw, 10);
    return Number.isFinite(value) ? value : null;
  } catch (e) {
    return null;
  }
};
const writePersistedDocsHeight = (height) => {
  try {
    if (height === null) {
      window.localStorage.removeItem(FIELD_DOCS_HEIGHT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FIELD_DOCS_HEIGHT_STORAGE_KEY, String(height));
    }
  } catch (e) {
    // ignore storage errors (quota / privacy mode)
  }
};

const RequestBody = ({ item, collection }) => {
  const dispatch = useDispatch();
  const editorRef = useRef(null);
  const body = item.draft ? get(item, 'draft.request.body') : get(item, 'request.body');
  const bodyMode = item.draft ? get(item, 'draft.request.body.mode') : get(item, 'request.body.mode');
  const { displayedTheme } = useTheme();
  const preferences = useSelector((state) => state.app.preferences);
  const [bodyScroll, setBodyScroll] = usePersistedState({ key: `request-body-${bodyMode}-scroll-${item.uid}`, default: 0 });
  const [showFieldDocs, setShowFieldDocs] = useState(false);

  // Field docs panel height. null keeps the default auto behavior (max-height 45%);
  // once the user drags the divider, a fixed px height is persisted and applied.
  const [savedDocsHeight, setSavedDocsHeightState] = useState(readPersistedDocsHeight);
  const setSavedDocsHeight = useCallback((height) => {
    setSavedDocsHeightState(height);
    writePersistedDocsHeight(height);
  }, []);
  const [draggedDocsHeight, setDraggedDocsHeight] = useState(null);
  // effective height: prefer the height the user is dragging now, otherwise fall back to the persisted one
  const docsHeight = draggedDocsHeight ?? savedDocsHeight;
  const wrapperRef = useRef(null);
  const docsResizeRef = useRef(null);
  const [isResizingDocs, setIsResizingDocs] = useState(false);

  const onDocsResizeStart = useCallback((e) => {
    const wrapper = wrapperRef.current;
    const docsEl = wrapper?.querySelector('[data-testid="body-field-docs"]');
    const startHeight = docsHeight ?? docsEl?.offsetHeight ?? FALLBACK_FIELD_DOCS_HEIGHT;
    docsResizeRef.current = {
      startY: e.clientY,
      startHeight,
      containerHeight: wrapper?.clientHeight || 0
    };
    setIsResizingDocs(true);
    e.preventDefault();
  }, [docsHeight]);

  useEffect(() => {
    if (!isResizingDocs) return undefined;
    const onMove = (e) => {
      const { startY, startHeight, containerHeight } = docsResizeRef.current || {};
      if (!Number.isFinite(startHeight)) return;
      // dragging down expands the docs panel, dragging up shrinks it
      const max = containerHeight > 0
        ? Math.max(MIN_FIELD_DOCS_HEIGHT, containerHeight - MIN_EDITOR_HEIGHT)
        : Number.POSITIVE_INFINITY;
      const next = Math.round(Math.min(max, Math.max(MIN_FIELD_DOCS_HEIGHT, startHeight + (e.clientY - startY))));
      docsResizeRef.current.lastHeight = next;
      setDraggedDocsHeight(next);
    };
    const onEnd = () => {
      setIsResizingDocs(false);
      const finalHeight = docsResizeRef.current?.lastHeight;
      if (Number.isFinite(finalHeight)) {
        setSavedDocsHeight(finalHeight);
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onEnd);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'row-resize';
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onEnd);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [isResizingDocs, setDraggedDocsHeight, setSavedDocsHeight]);

  const onDocsResizeReset = useCallback(() => {
    setDraggedDocsHeight(null);
    setSavedDocsHeight(null);
  }, [setSavedDocsHeight]);

  const onEdit = (value) => {
    dispatch(
      updateRequestBody({
        content: value,
        itemUid: item.uid,
        collectionUid: collection.uid
      })
    );
  };

  const onRun = () => dispatch(sendRequest(item, collection.uid));
  const onSave = () => dispatch(saveRequest(item.uid, collection.uid));

  if (['json', 'xml', 'text', 'sparql'].includes(bodyMode)) {
    let codeMirrorMode = {
      json: 'application/ld+json',
      text: 'application/text',
      xml: 'application/xml',
      sparql: 'application/sparql-query'
    };

    let bodyContent = {
      json: body.json,
      text: body.text,
      xml: body.xml,
      sparql: body.sparql
    };

    return (
      <StyledWrapper className={`w-full ${REQUEST_BODY_EDITOR_CLASS}`} data-testid="request-body-editor">
        <div ref={wrapperRef} className="flex flex-col h-full min-h-0">
          <div className="flex items-center justify-end">
            <button
              type="button"
              className="text-xs underline opacity-70 hover:opacity-100"
              data-testid="body-field-docs-toggle"
              onClick={() => setShowFieldDocs((v) => !v)}
            >
              {showFieldDocs ? __t('Hide field descriptions') : __t('Field descriptions')}
            </button>
          </div>
          {showFieldDocs ? (
            <>
              <BodyFieldDocs item={item} collection={collection} height={docsHeight} />
              <div
                className={`field-docs-resize-handle ${isResizingDocs ? 'resizing' : ''}`}
                data-testid="body-field-docs-resize-handle"
                title={__t('Drag to resize')}
                onMouseDown={onDocsResizeStart}
                onDoubleClick={onDocsResizeReset}
              />
            </>
          ) : null}
          <div className="flex-1 min-h-0">
            <CodeEditor
              ref={editorRef}
              collection={collection}
              item={item}
              theme={displayedTheme}
              font={get(preferences, 'font.codeFont', 'default')}
              fontSize={get(preferences, 'font.codeFontSize')}
              value={bodyContent[bodyMode] || ''}
              onEdit={onEdit}
              onRun={onRun}
              onSave={onSave}
              initialScroll={bodyScroll}
              onScroll={setBodyScroll}
              mode={codeMirrorMode[bodyMode]}
              enableVariableHighlighting={true}
              showHintsFor={['variables']}
            />
          </div>
        </div>
      </StyledWrapper>
    );
  }

  if (bodyMode === 'file') {
    return <FileBody item={item} collection={collection} />;
  }

  if (bodyMode === 'formUrlEncoded') {
    return <FormUrlEncodedParams item={item} collection={collection} />;
  }

  if (bodyMode === 'multipartForm') {
    return <MultipartFormParams item={item} collection={collection} />;
  }

  return <StyledWrapper className="w-full">{__t("No Body")}</StyledWrapper>;
};
export default RequestBody;
