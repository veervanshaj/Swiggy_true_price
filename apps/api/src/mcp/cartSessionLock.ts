/**
 * Per-session async FIFO mutex solving Swiggy Food MCP's single-restaurant cart constraint.
 * Guarantees that update_food_cart -> fetch_food_coupons -> apply_food_coupon -> get_food_cart
 * never interleave across concurrent calls for the same user session.
 */
export class CartSessionLock {
  private readonly queues = new Map<string, Promise<unknown>>();

  async runExclusive<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(sessionId) ?? Promise.resolve();

    let releaseNext!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseNext = resolve;
    });

    const tail = previous.then(() => current, () => current);
    this.queues.set(sessionId, tail);

    await previous.catch(() => undefined);

    try {
      return await fn();
    } finally {
      releaseNext();
      if (this.queues.get(sessionId) === tail) {
        this.queues.delete(sessionId);
      }
    }
  }
}

export const sharedCartSessionLock = new CartSessionLock();
