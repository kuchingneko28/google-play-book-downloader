import { describe, expect, it } from 'bun:test';
import { concurrentMap } from '../utils/async';

describe('concurrentMap', () => {
  it('processes all items and preserves order', async () => {
    const result = await concurrentMap([10, 20, 30], 2, async (value) => value * 2);
    expect(result).toEqual([20, 40, 60]);
  });

  it('respects the concurrency limit', async () => {
    let maxConcurrent = 0;
    let current = 0;

    const fn = async (value: number) => {
      current++;
      maxConcurrent = Math.max(maxConcurrent, current);
      await new Promise((resolve) => setTimeout(resolve, 10));
      current--;
      return value;
    };

    await concurrentMap([1, 2, 3, 4, 5], 2, fn);
    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });

  it('handles an empty array', async () => {
    expect(await concurrentMap([], 3, async (value: number) => value)).toEqual([]);
  });

  it('works with concurrency of 1 (sequential)', async () => {
    const order: number[] = [];
    await concurrentMap([1, 2, 3], 1, async (value) => {
      order.push(value);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return value;
    });
    expect(order).toEqual([1, 2, 3]);
  });
});
