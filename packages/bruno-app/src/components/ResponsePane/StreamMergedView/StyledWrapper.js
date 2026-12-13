import styled from 'styled-components';

const StyledWrapper = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;

  .stream-merged-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
    flex: 0 0 auto;
  }

  .stream-merged-format {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .stream-format-label {
    font-size: 12px;
    color: ${(props) => props.theme.colors?.text?.muted || '#888'};
    white-space: nowrap;
  }

  .stream-format-select {
    font-size: 12px;
    padding: 3px 6px;
    border-radius: 4px;
    max-width: 220px;
    border: 1px solid ${(props) => props.theme.codemirror?.border || '#ccc'};
    background: transparent;
    color: inherit;
    outline: none;
    cursor: pointer;
  }

  .stream-merged-body {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .stream-reasoning {
    flex: 0 0 auto;
    margin-bottom: 8px;
  }

  .stream-reasoning-title {
    font-size: 12px;
    font-weight: 600;
    color: ${(props) => props.theme.colors?.text?.muted || '#888'};
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    user-select: none;
  }

  .stream-reasoning-editor {
    height: 140px;
    width: 100%;
  }

  .stream-editor {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
  }

  .stream-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: 13px;
    color: ${(props) => props.theme.colors?.text?.muted || '#888'};
  }
`;

export default StyledWrapper;
