import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from 'providers/Theme';
import EndpointPickerModal from './EndpointPickerModal';

const discovery = {
  controllers: [
    {
      qualifiedName: 'com.example.UserController',
      simpleName: 'UserController',
      tag: 'User',
      endpoints: [
        { key: 'GET /users/{id}', method: 'GET', path: '/users/{id}', summary: '获取用户' },
        { key: 'POST /users', method: 'POST', path: '/users', summary: '创建用户' }
      ]
    },
    {
      qualifiedName: 'com.example.OrderController',
      simpleName: 'OrderController',
      tag: 'Order',
      endpoints: [{ key: 'GET /orders', method: 'GET', path: '/orders', summary: '订单列表' }]
    }
  ]
};

const renderPicker = (props = {}) => render(
  <ThemeProvider>
    <EndpointPickerModal
      discovery={discovery}
      scanning={false}
      scanError=""
      includeText=""
      onIncludeChange={jest.fn()}
      onScan={jest.fn()}
      canScan
      selectedClasses={[]}
      selectedMethods={[]}
      onConfirm={jest.fn()}
      onClose={jest.fn()}
      {...props}
    />
  </ThemeProvider>
);

const controllerBox = (simpleName) => screen.getByTestId(`endpoint-class-com.example.${simpleName}`);

describe('EndpointPickerModal', () => {
  it('renders the controllers in a full-size modal', () => {
    renderPicker();

    expect(screen.getByTestId('endpoint-picker-modal')).toBeInTheDocument();
    expect(screen.getByText('UserController')).toBeInTheDocument();
    expect(screen.getByText('OrderController')).toBeInTheDocument();
    expect(screen.getByTestId('endpoint-picker-tree')).toBeInTheDocument();
  });

  it('opens with nothing ticked and hands the draft back on confirm', () => {
    const onConfirm = jest.fn();
    renderPicker({ onConfirm });

    expect(controllerBox('UserController').checked).toBe(false);
    expect(controllerBox('OrderController').checked).toBe(false);
    expect(screen.getByTestId('endpoint-picker-count')).toHaveTextContent('Selected 0 of 3 endpoints');

    // Tick one controller, then confirm: only the ticked one is handed back.
    fireEvent.click(controllerBox('UserController'));
    fireEvent.click(screen.getByTestId('endpoint-picker-modal-submit-btn'));

    expect(onConfirm).toHaveBeenCalledWith({
      classes: ['com.example.UserController'],
      methods: []
    });
  });

  it('disables confirm until at least one endpoint is ticked', () => {
    const onConfirm = jest.fn();
    renderPicker({ onConfirm });

    const submit = () => screen.getByTestId('endpoint-picker-modal-submit-btn');
    expect(submit()).toBeDisabled();
    expect(screen.getByText('Select at least one endpoint to continue')).toBeInTheDocument();

    fireEvent.click(controllerBox('OrderController'));
    expect(submit()).not.toBeDisabled();
    expect(screen.queryByText('Select at least one endpoint to continue')).not.toBeInTheDocument();

    // Untick it again: back to nothing selected, confirm blocked and no payload sent.
    fireEvent.click(controllerBox('OrderController'));
    expect(submit()).toBeDisabled();
    fireEvent.click(submit());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('resets the draft to nothing ticked after a scan inside the picker', async () => {
    const onConfirm = jest.fn();
    renderPicker({
      onConfirm,
      selectedClasses: ['com.example.OrderController'],
      onScan: jest.fn(async () => discovery)
    });

    expect(controllerBox('OrderController').checked).toBe(true);

    fireEvent.click(screen.getByTestId('project-sync-scan'));

    await waitFor(() => expect(controllerBox('OrderController').checked).toBe(false));
    expect(controllerBox('UserController').checked).toBe(false);
  });

  it('starts from an explicit selection of single endpoints', () => {
    const onConfirm = jest.fn();
    renderPicker({
      onConfirm,
      selectedClasses: [],
      selectedMethods: ['GET /orders']
    });

    expect(controllerBox('UserController').checked).toBe(false);
    fireEvent.click(screen.getByTestId('endpoint-picker-modal-submit-btn'));

    expect(onConfirm).toHaveBeenCalledWith({ classes: [], methods: ['GET /orders'] });
  });

  it('drops the draft selection on cancel', () => {
    jest.useFakeTimers();
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    renderPicker({ onConfirm, onClose });

    fireEvent.click(controllerBox('UserController'));
    fireEvent.click(screen.getByText('Cancel'));
    // The modal fades out before it calls handleCancel.
    jest.advanceTimersByTime(1000);
    jest.useRealTimers();

    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('starts from the committed selection', () => {
    renderPicker({ selectedClasses: ['com.example.OrderController'] });

    expect(controllerBox('OrderController').checked).toBe(true);
    expect(controllerBox('UserController').checked).toBe(false);
  });

  it('selects and clears everything', () => {
    renderPicker();

    fireEvent.click(screen.getByTestId('project-sync-select-all'));
    expect(screen.getByTestId('endpoint-picker-count')).toHaveTextContent('Selected 3 of 3 endpoints');

    fireEvent.click(screen.getByTestId('project-sync-clear'));
    expect(screen.getByTestId('endpoint-picker-count')).toHaveTextContent('Selected 0 of 3 endpoints');
  });

  it('filters controllers by endpoint path', () => {
    renderPicker();

    fireEvent.change(screen.getByTestId('project-sync-filter'), { target: { value: '/orders' } });

    expect(screen.queryByText('UserController')).not.toBeInTheDocument();
    expect(screen.getByText('OrderController')).toBeInTheDocument();
  });
});
