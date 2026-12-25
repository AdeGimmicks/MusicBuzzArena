const automaticTax = process.env.STRIPE_AUTOMATIC_TAX === "true";
const rateConfig = process.env.STRIPE_PROCESSING_RATES;
const rates = { usd: { basisPoints: 290, fixedMinor: 30 } };

if (rateConfig) {
  const configured = JSON.parse(rateConfig);
  if (!configured || typeof configured !== "object" || Array.isArray(configured)) {
    throw new Error("STRIPE_PROCESSING_RATES must be a currency-to-rate object.");
  }
  for (const [currency, rate] of Object.entries(configured)) {
    if (!/^[a-z]{3}$/.test(currency) || !Number.isInteger(rate?.basisPoints) ||
        rate.basisPoints < 0 || rate.basisPoints >= 10000 ||
        !Number.isSafeInteger(rate.fixedMinor) || rate.fixedMinor < 0 || rate.fixedMinor > 999999) {
      throw new Error(`Invalid Stripe processing rate for ${currency}.`);
    }
    rates[currency] = rate;
  }
}

function quotePurchase(productSubtotal, currency) {
  const { basisPoints, fixedMinor } = rates[currency] || { basisPoints: 0, fixedMinor: 0 };
  // Find the lowest total that covers the estimated fee on the entire charge.
  const advertisedTotal = Math.ceil(((productSubtotal + fixedMinor) * 10000 - 4999) / (10000 - basisPoints));
  return {
    currency, productSubtotal, paymentProcessingFee: advertisedTotal - productSubtotal,
    advertisedTotal, taxAmount: automaticTax ? null : 0,
    totalAmountDue: automaticTax ? null : advertisedTotal,
  };
}

function matchesQuote(expected, pricing) {
  return expected?.currency === pricing.currency && expected.advertisedTotal === pricing.advertisedTotal &&
    expected.productSubtotal === pricing.productSubtotal && expected.taxAmount === pricing.taxAmount;
}

function paidPricing(pricing, session) {
  const taxAmount = session.total_details?.amount_tax ?? 0;
  if (!Number.isSafeInteger(taxAmount) || taxAmount < 0 || pricing.currency !== session.currency ||
      pricing.advertisedTotal + taxAmount !== session.amount_total ||
      (session.amount_subtotal != null && session.amount_subtotal !== pricing.advertisedTotal) ||
      (pricing.taxAmount !== null && pricing.taxAmount !== taxAmount)) return null;
  return { ...pricing, taxAmount, totalAmountDue: session.amount_total };
}

function taxCheckoutOptions() {
  return automaticTax ? { automatic_tax: { enabled: true }, billing_address_collection: "required" } : {};
}

function checkoutTaxBehavior() {
  return automaticTax ? { tax_behavior: "exclusive" } : {};
}

function checkoutPriceDescription(pricing, format, subtotalLabel = "Product subtotal") {
  return `${subtotalLabel} ${format(pricing.productSubtotal)}. Stripe processing fee ${format(pricing.paymentProcessingFee)} is included in the total.`;
}

module.exports = { quotePurchase, matchesQuote, paidPricing, taxCheckoutOptions, checkoutTaxBehavior, checkoutPriceDescription };
