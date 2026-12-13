import { t as __t } from 'i18n/t';
import React, { useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import get from 'lodash/get';
import CodeEditor from 'components/CodeEditor/index';
import SegmentedControl from 'ui/SegmentedControl';
import { useTheme } from 'providers/Theme';
import { parseSSE } from 'utils/sse/parseSSE';
import { detectStreamFormat, STREAM_FORMAT_LABELS } from 'utils/sse/formats';
import { mergeStream } from 'utils/sse/mergeStream';
import StyledWrapper from './StyledWrapper';

/**
 * Renders a text-first, "merged" view of an SSE response, plus the
 * reconstructed JSON payload when the detected format provides one.
 *
 * The raw body is taken from `item.response.rawStreamBody` when the request
 * has finished (byte-accurate, rebuilt in the main process). While streaming,
 * or after a cancel, it falls back to the collected `incoming` chunks.
 */
const StreamMergedView = ({ item, collection }) => {
  const preferences = useSelector((state) => state.app.preferences) || {};
  const { displayedTheme } = useTheme();
  const [activeTab, setActiveTab] = useState('text');
  const [overrideFormat, setOverrideFormat] = useState('');
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const response = item.response || {};
  const isRunning = Boolean(response.stream?.running);

  const rawText = useMemo(() => {
    if (typeof response.rawStreamBody === 'string') {
      return response.rawStreamBody;
    }

    const entries = Array.isArray(response.data) ? response.data : [];

    return entries
      .filter((entry) => entry && entry.type === 'incoming')
      .map((entry) => (typeof entry.message === 'string' ? entry.message : ''))
      .join('');
  }, [response.rawStreamBody, response.data]);

  const events = useMemo(() => parseSSE(rawText), [rawText]);
  const detectedFormat = useMemo(() => detectStreamFormat(events), [events]);
  const formatId = overrideFormat || detectedFormat;

  const merged = useMemo(() => {
    try {
      return mergeStream(events, formatId);
    } catch (error) {
      return { format: formatId, text: '', reasoning: '', object: null };
    }
  }, [events, formatId]);

  const hasObject = merged.object !== null && merged.object !== undefined;
  const effectiveTab = activeTab === 'json' && !hasObject ? 'text' : activeTab;
  const hasContent = Boolean(merged.text) || Boolean(merged.reasoning) || hasObject;

  const jsonValue = useMemo(() => {
    if (!hasObject) return '';
    try {
      return JSON.stringify(merged.object, null, 2);
    } catch (error) {
      return '';
    }
  }, [hasObject, merged.object]);

  const formatOptions = useMemo(
    () => Object.entries(STREAM_FORMAT_LABELS).map(([value, label]) => ({ value, label })),
    []
  );

  const font = get(preferences, 'font.codeFont', 'default');
  const fontSize = get(preferences, 'font.codeFontSize', undefined);

  if (!hasContent && !isRunning) {
    return (
      <StyledWrapper>
        <div className="stream-empty">{__t('No content to display')}</div>
      </StyledWrapper>
    );
  }

  return (
    <StyledWrapper>
      <div className="stream-merged-toolbar">
        <div className="stream-merged-format">
          <span className="stream-format-label">{__t('Format')}</span>
          <select
            className="stream-format-select"
            value={overrideFormat}
            onChange={(event) => setOverrideFormat(event.target.value)}
            aria-label={__t('Format')}
          >
            <option value="">{`${__t('Auto')} (${STREAM_FORMAT_LABELS[detectedFormat] || detectedFormat})`}</option>
            {formatOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <SegmentedControl
          ariaLabel={__t('Format')}
          value={effectiveTab}
          onChange={setActiveTab}
          items={[
            { value: 'text', label: __t('Text') },
            { value: 'json', label: 'JSON', disabled: !hasObject }
          ]}
        />
      </div>

      <div className="stream-merged-body">
        {effectiveTab === 'json' ? (
          <div className="stream-editor">
            <CodeEditor
              docKey={`sse-merged:${item.uid}:json`}
              mode="application/json"
              theme={displayedTheme}
              enableLineWrapping
              font={font}
              fontSize={fontSize}
              value={jsonValue}
              item={item}
              collection={collection}
              readOnly
            />
          </div>
        ) : (
          <>
            {merged.reasoning ? (
              <div className="stream-reasoning">
                <div
                  className="stream-reasoning-title"
                  role="button"
                  tabIndex={0}
                  onClick={() => setReasoningOpen((open) => !open)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setReasoningOpen((open) => !open);
                    }
                  }}
                >
                  <span>{reasoningOpen ? '▾' : '▸'}</span>
                  <span>{__t('Reasoning')}</span>
                </div>
                {reasoningOpen ? (
                  <div className="stream-reasoning-editor">
                    <CodeEditor
                      docKey={`sse-merged:${item.uid}:reasoning`}
                      mode="text/plain"
                      theme={displayedTheme}
                      enableLineWrapping
                      font={font}
                      fontSize={fontSize}
                      value={merged.reasoning}
                      item={item}
                      collection={collection}
                      readOnly
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="stream-editor">
              {merged.text ? (
                <CodeEditor
                  docKey={`sse-merged:${item.uid}:text`}
                  mode="text/plain"
                  theme={displayedTheme}
                  enableLineWrapping
                  font={font}
                  fontSize={fontSize}
                  value={merged.text}
                  item={item}
                  collection={collection}
                  readOnly
                />
              ) : (
                <div className="stream-empty">{__t('Waiting for stream...')}</div>
              )}
            </div>
          </>
        )}
      </div>
    </StyledWrapper>
  );
};

export default StreamMergedView;
