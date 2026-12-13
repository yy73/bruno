import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider } from 'providers/Theme';

jest.mock('nanoid', () => ({ customAlphabet: () => () => 'job-id-1' }));

const mockDispatch = jest.fn();
jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch, useSelector: () => ({}) }));
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { loading: jest.fn(() => 'toast-id'), success: jest.fn(), error: jest.fn() }
}));
jest.mock('providers/ReduxStore/slices/collections', () => ({ brunoConfigUpdateEvent: jest.fn(() => ({})) }));

import ProjectSyncModal from './index';

const collection = {
  uid: 'coll-1',
  pathname: '/tmp/coll',
  items: [],
  environments: [],
  runtimeVariables: {},
  globalEnvironmentVariables: {},
  brunoConfig: {}
};

const never = () => new Promise(() => {});

const setup = (invoke) => {
  window.ipcRenderer = { invoke: jest.fn(invoke), send: jest.fn(), on: jest.fn() };
  return render(
    <ThemeProvider>
      <ProjectSyncModal collection={collection} onClose={jest.fn()} />
    </ThemeProvider>
  );
};

const fillAndSubmit = async () => {
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.change(screen.getByTestId('project-sync-path'), { target: { value: '/tmp/project' } });
  fireEvent.click(screen.getByTestId('project-sync-modal-submit-btn'));
  await act(async () => {
    await Promise.resolve();
  });
};

describe('ProjectSyncModal saving state', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows a blocking loading box while the save is running', async () => {
    setup((channel) => {
      if (channel === 'renderer:get-project-binding') return Promise.resolve({ binding: null });
      if (channel === 'renderer:bind-and-sync-from-project') return never();
      return Promise.resolve({});
    });

    await fillAndSubmit();

    const overlay = screen.getByTestId('project-sync-saving');
    expect(overlay).toBeInTheDocument();
    expect(overlay).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('project-sync-saving-elapsed')).toHaveTextContent('Elapsed 0s');
  });

  it('ignores Escape and the cancel button while saving', async () => {
    const onClose = jest.fn();
    window.ipcRenderer = {
      invoke: jest.fn((channel) => {
        if (channel === 'renderer:get-project-binding') return Promise.resolve({ binding: null });
        if (channel === 'renderer:bind-and-sync-from-project') return never();
        return Promise.resolve({});
      }),
      send: jest.fn(),
      on: jest.fn()
    };
    render(
      <ThemeProvider>
        <ProjectSyncModal collection={collection} onClose={onClose} />
      </ThemeProvider>
    );
    await fillAndSubmit();

    fireEvent.keyDown(document, { keyCode: 27, key: 'Escape' });
    jest.advanceTimersByTime(1000);
    fireEvent.click(screen.getByText('Cancel'));
    jest.advanceTimersByTime(1000);

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-sync-saving')).toBeInTheDocument();
  });

  it('times out after the 180s budget, cancels the main-process job and releases the overlay', async () => {
    const invoke = jest.fn((channel) => {
      if (channel === 'renderer:get-project-binding') return Promise.resolve({ binding: null });
      if (channel === 'renderer:bind-and-sync-from-project') return never();
      return Promise.resolve({});
    });
    setup(invoke);

    await fillAndSubmit();
    expect(screen.getByTestId('project-sync-saving')).toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(180000);
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledWith('renderer:cancel-project-sync', expect.objectContaining({ jobId: expect.any(String) }));
    expect(screen.queryByTestId('project-sync-saving')).not.toBeInTheDocument();
    expect(screen.getByText(/Sync timed out: Scanning the project/)).toBeInTheDocument();
  });
});
