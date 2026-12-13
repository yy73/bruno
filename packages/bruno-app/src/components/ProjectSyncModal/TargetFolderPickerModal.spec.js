import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from 'providers/Theme';
import TargetFolderPickerModal from './TargetFolderPickerModal';

const COLLECTION_PATH = '/tmp/coll';
const items = [
  {
    uid: 'n1',
    type: 'folder',
    name: 'user-service',
    pathname: `${COLLECTION_PATH}/user-service`,
    items: [{ uid: 'n2', type: 'folder', name: '待办中心', pathname: `${COLLECTION_PATH}/user-service/待办中心`, items: [] }]
  },
  { uid: 'w1', type: 'folder', name: 'workflow-service', pathname: `${COLLECTION_PATH}/workflow-service`, items: [] }
];

const renderPicker = (props = {}) =>
  render(
    <ThemeProvider>
      <TargetFolderPickerModal
        items={items}
        collectionPath={COLLECTION_PATH}
        value=""
        onConfirm={jest.fn()}
        onClose={jest.fn()}
        {...props}
      />
    </ThemeProvider>
  );

const tree = () => screen.getByTestId('target-folder-picker-tree');
const node = (dataPath) => tree().querySelector(`[data-testid="target-folder-picker-tree-node"][data-path="${dataPath}"]`);

describe('TargetFolderPickerModal', () => {
  it('renders the folder tree inside a modal', () => {
    renderPicker();

    expect(screen.getByTestId('target-folder-picker-modal')).toBeInTheDocument();
    expect(tree()).toBeInTheDocument();
    expect(screen.getByText('Collection root')).toBeInTheDocument();
    expect(screen.getByText('workflow-service')).toBeInTheDocument();
  });

  it('hands the picked folder back on confirm', () => {
    const onConfirm = jest.fn();
    renderPicker({ onConfirm });

    fireEvent.click(node('workflow-service'));
    fireEvent.click(screen.getByTestId('target-folder-picker-modal-submit-btn'));

    expect(onConfirm).toHaveBeenCalledWith('workflow-service');
  });

  it('keeps the commit when the picker is cancelled', () => {
    jest.useFakeTimers();
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    renderPicker({ onConfirm, onClose });

    fireEvent.click(node('workflow-service'));
    fireEvent.click(screen.getByText('Cancel'));
    jest.advanceTimersByTime(1000);
    jest.useRealTimers();

    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('starts from the current value and expands its branch', () => {
    renderPicker({ value: 'user-service/待办中心' });

    expect(node('user-service/待办中心')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('target-folder-picker-value')).toHaveTextContent('user-service/待办中心');
  });

  it('accepts a new folder name typed into the field', () => {
    const onConfirm = jest.fn();
    renderPicker({ onConfirm });

    fireEvent.change(screen.getByTestId('target-folder-picker-input'), { target: { value: 'brand-new' } });
    expect(screen.getByTestId('target-folder-picker-value')).toHaveTextContent('brand-new');

    fireEvent.click(screen.getByTestId('target-folder-picker-modal-submit-btn'));
    expect(onConfirm).toHaveBeenCalledWith('brand-new');
  });

  it('can go back to the collection root', () => {
    const onConfirm = jest.fn();
    renderPicker({ onConfirm, value: 'workflow-service' });

    fireEvent.click(node(''));
    fireEvent.click(screen.getByTestId('target-folder-picker-modal-submit-btn'));

    expect(onConfirm).toHaveBeenCalledWith('');
  });
});
