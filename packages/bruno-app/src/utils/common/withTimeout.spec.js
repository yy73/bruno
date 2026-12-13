import { withTimeout } from './withTimeout';

describe('withTimeout', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves with the promise value when it settles in time', async () => {
    const promise = withTimeout(Promise.resolve('ok'), 1000, 'timeout');
    await expect(promise).resolves.toBe('ok');
  });

  it('rejects with the given message once the budget is used up', async () => {
    const never = new Promise(() => {});
    const promise = withTimeout(never, 1000, 'did not finish within 1s');
    jest.advanceTimersByTime(1000);
    await expect(promise).rejects.toThrow('did not finish within 1s');
  });

  it('propagates the original rejection', async () => {
    const failing = Promise.reject(new Error('boom'));
    await expect(withTimeout(failing, 1000, 'timeout')).rejects.toThrow('boom');
  });

  it('does not fire a late rejection after the promise already settled', async () => {
    const promise = withTimeout(Promise.resolve('ok'), 50, 'timeout');
    await expect(promise).resolves.toBe('ok');
    // Advancing past the budget must not produce an unhandled rejection.
    expect(() => jest.advanceTimersByTime(1000)).not.toThrow();
    await Promise.resolve();
  });
});
