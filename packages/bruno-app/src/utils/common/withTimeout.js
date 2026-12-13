/**
 * Resolve/reject with `promise`, but reject with `message` if it takes longer than `ms`.
 * The timer is always cleared, so a late settle cannot fire a stray rejection.
 */
export const withTimeout = (promise, ms, message) => {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(ms, 0));
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

export default withTimeout;
