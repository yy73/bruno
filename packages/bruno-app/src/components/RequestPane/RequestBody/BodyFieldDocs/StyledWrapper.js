import styled from 'styled-components';

const Wrapper = styled.div`
  border: 1px solid ${(props) => props.theme.table?.border || 'rgba(128,128,128,0.25)'};
  border-radius: 4px;
  padding: 8px 10px;
  margin-bottom: 8px;
  max-height: 45%;
  overflow: auto;
  background: ${(props) => props.theme.table?.background || 'transparent'};

  th, td {
    border-bottom: 1px solid rgba(128, 128, 128, 0.12);
  }
`;

export default Wrapper;
