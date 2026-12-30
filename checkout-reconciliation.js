// Operational payment records are independent of optional visitor monitoring.
function createCheckoutReconciliation({ database, stripe, recordDownload, recordSupport }) {
  async function pending() {
    const db = await database();
    if (!db) throw new Error("Payment persistence is unavailable");
    return db.collection("pendingMusicCheckouts");
  }

  async function track(session) {
    const type = session.metadata?.checkoutType;
    if (!["download", "support"].includes(type) || !session.id) return;
    const rows = await pending();
    await rows.updateOne({ _id: session.id }, { $setOnInsert: {
      type, createdAt: new Date(), nextCheckAt: new Date(),
    } }, { upsert: true });
  }

  async function reconcile() {
    if (!stripe) return;
    const rows = await pending();
    // Claim work before calling Stripe; failures remain retryable after a minute.
    const cursor = rows.find({ nextCheckAt: { $lte: new Date() } }).sort({ nextCheckAt: 1 }).limit(50);
    for await (const row of cursor) {
      await rows.updateOne({ _id: row._id }, { $set: { nextCheckAt: new Date(Date.now() + 60000) } });
      try {
        const session = await stripe.checkout.sessions.retrieve(row._id);
        if (session.payment_status === "paid") {
          const type = session.metadata?.checkoutType;
          const result = type === "download" ? await recordDownload(session)
            : type === "support" ? await recordSupport(session) : null;
          if (result?.status !== 200) throw new Error("Payment recording failed");
          await rows.deleteOne({ _id: row._id });
        } else if (session.status === "expired") {
          await rows.deleteOne({ _id: row._id });
        }
      } catch (error) {
        console.error("Checkout reconciliation will retry:", error.name);
      }
    }
  }

  return { track, reconcile };
}

module.exports = { createCheckoutReconciliation };
