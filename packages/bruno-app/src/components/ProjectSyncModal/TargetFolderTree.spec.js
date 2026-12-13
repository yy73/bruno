import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import TargetFolderTree from './TargetFolderTree';

const COLLECTION_PATH = '/tmp/coll';

const items = [
  {
    uid: 'n1',
    type: 'folder',
    name: 'notice-service',
    pathname: `${COLLECTION_PATH}/notice-service`,
    items: [
      {
        uid: 'n2',
        type: 'folder',
        name: '待办中心',
        pathname: `${COLLECTION_PATH}/notice-service/待办中心`,
        items: []
      },
      { uid: 'n3', type: 'http-request', name: 'list', pathname: `${COLLECTION_PATH}/notice-service/list`, request: {} }
    ]
  },
  {
    uid: 'u1',
    type: 'folder',
    name: 'user-service',
    pathname: `${COLLECTION_PATH}/user-service`,
    items: []
  }
];

const renderTree = (props = {}) => render(
  <TargetFolderTree items={items} collectionPath={COLLECTION_PATH} value="" onChange={jest.fn()} {...props} />
);

const node = (path) => screen.getAllByRole('treeitem').find((el) => el.getAttribute('data-path') === path);
const row = (path) => screen.getByTestId('target-folder-tree').querySelector(`[data-testid="target-folder-tree-row"][data-path="${path}"]`);
const toggle = (path) => {
  const row = screen.getByTestId('target-folder-tree').querySelector(`[data-testid="target-folder-tree-toggle"][data-path="${path}"]`);
  fireEvent.click(row);
};

describe('TargetFolderTree', () => {
  it('renders the collection root and the top-level folders', () => {
    renderTree();

    expect(screen.getByText('Collection root')).toBeInTheDocument();
    expect(screen.getByText('notice-service')).toBeInTheDocument();
    expect(screen.getByText('user-service')).toBeInTheDocument();
  });

  it('hides children until the branch is expanded', () => {
    renderTree();

    expect(screen.queryByText('待办中心')).not.toBeInTheDocument();
    toggle('notice-service');

    expect(screen.getByText('待办中心')).toBeInTheDocument();
    expect(row('notice-service/待办中心').getAttribute('data-depth')).toBe('1');
  });

  it('lists folders only, not requests', () => {
    renderTree();
    toggle('notice-service');

    expect(screen.queryByText('list')).not.toBeInTheDocument();
  });

  it('selects the clicked folder by its collection-relative path', () => {
    const onChange = jest.fn();
    renderTree({ onChange });
    toggle('notice-service');
    fireEvent.click(node('notice-service/待办中心'));

    expect(onChange).toHaveBeenCalledWith('notice-service/待办中心');
  });

  it('selects the collection root as an empty value', () => {
    const onChange = jest.fn();
    renderTree({ onChange, value: 'user-service' });
    fireEvent.click(screen.getByText('Collection root'));

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('expands the branches of the given value and marks it selected', () => {
    renderTree({ value: 'notice-service/待办中心' });

    const selected = node('notice-service/待办中心');
    expect(selected).toBeInTheDocument();
    expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('notice-service')).toBeInTheDocument();
  });

  it('expands a branch when the value changes from outside', () => {
    const { rerender } = renderTree();
    expect(screen.queryByText('待办中心')).not.toBeInTheDocument();

    rerender(
      <TargetFolderTree items={items} collectionPath={COLLECTION_PATH} value="notice-service/待办中心" onChange={jest.fn()} />
    );

    expect(screen.getByText('待办中心')).toBeInTheDocument();
  });

  it('picks up folders added to the collection tree while open', () => {
    const { rerender } = renderTree();
    expect(screen.queryByText('workflow-service')).not.toBeInTheDocument();

    rerender(
      <TargetFolderTree
        items={[...items, { uid: 'w1', type: 'folder', name: 'workflow-service', pathname: `${COLLECTION_PATH}/workflow-service`, items: [] }]}
        collectionPath={COLLECTION_PATH}
        value=""
        onChange={jest.fn()}
      />
    );

    expect(screen.getByText('workflow-service')).toBeInTheDocument();
  });
});