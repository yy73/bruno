import styled from 'styled-components';

const Wrapper = styled.div`
  .field-docs-resize-handle {
    height: 5px;
    margin-bottom: 4px;
    cursor: row-resize;
    border-radius: 3px;
    transition: background-color 0.15s ease;

    &:hover,
    &.resizing {
      background-color: ${(props) => props.theme.requestTabPanel.dragbar.activeBorder};
    }

    &.resizing {
      opacity: 0.8;
    }
  }
`;

export default Wrapper;
