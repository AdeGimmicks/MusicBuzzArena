const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCheckoutReconciliation } = require("../checkout-reconciliation");

test("persisted checkouts confirm without browser return, retry failures, and never fulfill unpaid sessions", async () => {
  const saved = new Map();
  const calls = [];
  const sessions = {
    paid: { id: "paid", payment_status: "paid", metadata: { checkoutType: "download" } },
    support: { id: "support", payment_status: "paid", metadata: { checkoutType: "support" } },
    open: { id: "open", payment_status: "unpaid", status: "open", metadata: { checkoutType: "download" } },
    expired: { id: "expired", payment_status: "unpaid", status: "expired", metadata: { checkoutType: "download" } },
    retry: { id: "retry", payment_status: "paid", metadata: { checkoutType: "download" } },
  };
  const rows = {
    async updateOne(query, update) {
      if (!saved.has(query._id)) saved.set(query._id, { _id: query._id, ...update.$setOnInsert });
      Object.assign(saved.get(query._id), update.$set);
    },
    find(query) {
      const snapshot = [...saved.values()].filter(row => row.nextCheckAt <= query.nextCheckAt.$lte);
      return { sort() { return this; }, limit() { return this; }, async *[Symbol.asyncIterator]() { yield* snapshot; } };
    },
    async deleteOne(query) { saved.delete(query._id); },
  };
  let fail = true;
  const monitor = createCheckoutReconciliation({
    database: async () => ({ collection: () => rows }),
    stripe: { checkout: { sessions: { retrieve: async id => sessions[id] } } },
    recordDownload: async session => {
      if (session.id === "retry" && fail) return { status: 503 };
      calls.push(session.id); return { status: 200 };
    },
    recordSupport: async session => { calls.push(session.id); return { status: 200 }; },
  });
  for (const session of Object.values(sessions)) await monitor.track(session);
  await monitor.track(sessions.paid);
  assert.equal(saved.size, 5);
  await monitor.reconcile();
  assert.deepEqual(calls, ["paid", "support"]);
  assert.deepEqual([...saved.keys()], ["open", "retry"]);
  fail = false;
  saved.get("retry").nextCheckAt = new Date(0);
  await monitor.reconcile();
  assert.deepEqual(calls, ["paid", "support", "retry"]);
  assert.deepEqual([...saved.keys()], ["open"]);
  await monitor.reconcile();
  assert.equal(calls.length, 3);
});
