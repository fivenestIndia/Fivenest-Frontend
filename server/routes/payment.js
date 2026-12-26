import express from "express";
import crypto from "crypto";
import Razorpay from "razorpay";
import Transaction from "../models/Transaction.js";
import License from "../models/License.js";
import { sendLicenseEmail } from "../services/emailService.js";
import { requireAuth, isOwnerUser } from '../middleware/auth.js';
import { PLAN_CONFIG } from "../config/plans.js";

const router = express.Router();

// Initialize Razorpay
// Note: When deploying, these should be configured in Render dashboard.
const getRazorpayInstance = () => {
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID || "rzp_test_placeholder",
    key_secret: process.env.RAZORPAY_KEY_SECRET || "placeholder_secret",
  });
};

// Helper function to generate license keys
const generateLicenseKey = () => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const segment = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return `FN-${segment()}-${segment()}-${segment()}`;
};

// Helper to determine device limit based on plan (All plans limited to 1 device)
const getMaxDevices = (planId) => {
  return 1;
};

/**
 * @route POST /api/payment/create-link
 * @desc Create a Razorpay payment link for hosted checkout with GPay / UPI Autopay support
 */
router.post("/create-link", requireAuth, async (req, res) => {
  const { amount, phone, planName, planId, billingCycle, returnUrl } = req.body;
  const email = (req.user.email || req.body.email || "").toLowerCase().trim();

  if (!amount || !email || !phone || !planId || !planName) {
    return res.status(400).json({ error: "Missing required checkout parameters." });
  }

  try {
    const razorpay = getRazorpayInstance();

    const rawReturnUrl = (returnUrl || "https://www.fivenest.in").trim().replace(/\/+$/, "");
    const cleanSuccessUrl = rawReturnUrl.endsWith("/success") ? rawReturnUrl : `${rawReturnUrl}/success`;

    const cycle = billingCycle || "monthly";

    // Create payment link using Razorpay Link API with recurring auto-pay flags
    const paymentLinkOptions = {
      amount: amount * 100, // Razorpay amount is in Paisa (1 INR = 100 Paisa)
      currency: "INR",
      accept_partial: false,
      description: `Fivenest ${planName} - ${cycle === "yearly" ? "Yearly Subscription" : "Monthly Auto-Pay Subscription"} (1 Device)`,
      customer: {
        name: "Fivenest Customer",
        email: email,
        contact: phone,
      },
      notify: {
        sms: false,
        email: true,
      },
      reminder_enable: true,
      notes: {
        planId: planId,
        planName: planName,
        email: email,
        phone: phone,
        billingCycle: cycle,
        subscriptionType: "recurring_autopay",
        maxDevices: "1",
        autopayEnabled: "true",
      },
      callback_url: `${cleanSuccessUrl}?planId=${planId}&email=${encodeURIComponent(email)}`,
      callback_method: "get",
    };

    const paymentLink = await razorpay.paymentLink.create(paymentLinkOptions);

    return res.status(200).json({ url: paymentLink.short_url });
  } catch (error) {
    console.error("Razorpay Payment Link Creation Error:", error);
    return res.status(500).json({ error: error.message || "Failed to create payment link." });
  }
});

// Helper for full order fulfillment (license creation & email delivery)
export const fulfillOrder = async ({ paymentId, orderId, email, phone, planId, planName, amount }) => {
  if (!email || !planId) {
    throw new Error("Missing required parameter: email and planId are required.");
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanPlanId = planId.toLowerCase().trim();

  // 1. Check if transaction already exists for this paymentId
  if (paymentId) {
    const existingTx = await Transaction.findOne({ paymentId });
    if (existingTx) {
      const existingLicense = await License.findOne({ email: existingTx.email, planId: existingTx.planId }).sort({ createdAt: -1 });
      if (existingLicense) {
        const key = existingLicense.licenseKey || existingLicense.key;
        const emailSent = await sendLicenseEmail(existingTx.email, existingTx.phone, key, existingTx.planId, planName || existingTx.planId);
        return { success: true, licenseKey: key, emailSent, alreadyProcessed: true };
      }
    }
  }

  // 2. Check if an active license key already exists for this email & plan
  const existingActiveLicense = await License.findOne({ email: cleanEmail, planId: cleanPlanId }).sort({ createdAt: -1 });
  if (existingActiveLicense) {
    const key = existingActiveLicense.licenseKey || existingActiveLicense.key;
    const emailSent = await sendLicenseEmail(cleanEmail, phone || existingActiveLicense.phone, key, cleanPlanId, planName || cleanPlanId);
    return { success: true, licenseKey: key, emailSent, alreadyProcessed: true };
  }

  // 3. Save new Transaction
  const transaction = new Transaction({
    paymentId: paymentId || `pay_${Date.now()}`,
    orderId: orderId || `ord_${Date.now()}`,
    email: cleanEmail,
    phone: phone || "N/A",
    amount: amount || 0,
    planId: cleanPlanId,
    status: "success",
  });
  await transaction.save();

  // 4. Generate new License Key & Save
  const licenseKey = generateLicenseKey();
  const maxDevices = getMaxDevices(cleanPlanId);

  const license = new License({
    licenseKey,
    key: licenseKey,
    email: cleanEmail,
    phone: phone || "N/A",
    planId: cleanPlanId,
    planType: cleanPlanId,
    status: "active",
    isActive: true,
    maxDevices,
    activatedDevices: [],
    hwid: "",
    orderId: orderId || "N/A",
  });
  await license.save();

  console.log(`✅ License generated for ${cleanEmail}: ${licenseKey}`);

  // 5. Dispatch email via Brevo
  const emailSent = await sendLicenseEmail(cleanEmail, phone || "N/A", licenseKey, cleanPlanId, planName || cleanPlanId);
  if (!emailSent) {
    console.warn(`⚠️ License created (${licenseKey}), but email dispatch failed for ${cleanEmail}`);
  }

  return { success: true, licenseKey, emailSent };
};

/**
 * @route POST /api/payment/fulfill-order
 * @desc Fulfill order manually or on Success page redirect to guarantee license key email delivery
 */
router.post("/fulfill-order", requireAuth, async (req, res) => {
  const { paymentId, orderId, email, phone, planId, planName } = req.body;

  if (!email || !planId) {
    return res.status(400).json({ error: "Missing required fulfillment parameter: email and planId." });
  }

  const callerIsOwner = isOwnerUser(req.user);
  const callerEmail = (req.user.email || "").toLowerCase().trim();
  const targetEmail = email.toLowerCase().trim();

  if (!callerIsOwner && callerEmail !== targetEmail) {
    return res.status(403).json({ error: "Access denied. You can only fulfill orders for your own account." });
  }

  try {
    let verifiedAmount = 0;

    if (!callerIsOwner) {
      if (!paymentId) {
        return res.status(400).json({ error: "A valid Razorpay paymentId is required to fulfill an order." });
      }
      const razorpay = getRazorpayInstance();
      const payment = await razorpay.payments.fetch(paymentId);

      if (!payment || payment.status !== "captured") {
        return res.status(400).json({ error: "Payment has not been captured by Razorpay." });
      }
      if (orderId && payment.order_id && payment.order_id !== orderId) {
        return res.status(400).json({ error: "Payment does not match the specified order." });
      }

      const plan = PLAN_CONFIG[planId.toLowerCase().trim()];
      if (!plan) {
        return res.status(400).json({ error: "Invalid planId." });
      }

      verifiedAmount = Number((payment.amount / 100).toFixed(2));
      const minExpected = Math.min(plan.monthlyPrice || 0, plan.yearlyPrice || 0);
      if (verifiedAmount < minExpected) {
        return res.status(400).json({ error: `Paid amount (₹${verifiedAmount}) is less than the plan price (₹${minExpected}).` });
      }

      const paidEmail = (payment.notes?.email || payment.email || "").toLowerCase().trim();
      if (paidEmail && paidEmail !== callerEmail) {
        return res.status(403).json({ error: "Payment email does not match authenticated user." });
      }
    } else {
      verifiedAmount = Number(req.body.amount) || 0;
    }

    const result = await fulfillOrder({
      paymentId,
      orderId,
      email: targetEmail,
      phone,
      planId,
      planName,
      amount: verifiedAmount
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error("Fulfill order error:", error);
    return res.status(500).json({ error: error.message || "Failed to fulfill order." });
  }
});

/**
 * @route POST /api/payment/webhook
 * @desc Verify and handle Razorpay webhooks (e.g. payment.captured or payment_link.paid)
 */
router.post("/webhook", async (req, res) => {
  const signature = req.headers["x-razorpay-signature"];
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!signature || !webhookSecret) {
    console.warn("Webhook validation failed: missing signature or secret.");
    return res.status(400).send("Signature verification failed.");
  }

  try {
    // Verify Webhook Signature
    const rawBody = req.rawBody || JSON.stringify(req.body);
    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex");

    const sigBuf = Buffer.from(String(signature));
    const expBuf = Buffer.from(expectedSignature);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      console.warn("Webhook verification failed: Signature mismatch.");
      return res.status(400).send("Signature verification failed.");
    }

    const { event, payload } = req.body;
    console.log(`Received Razorpay webhook event: ${event}`);

    // We process both standard payment capture and payment link paid events
    if (event === "payment.captured" || event === "payment_link.paid") {
      const paymentEntity = payload.payment.entity;
      const linkEntity = payload.payment_link ? payload.payment_link.entity : null;

      // Extract details from notes (stored on payment link or payment metadata)
      const notes = paymentEntity.notes || (linkEntity ? linkEntity.notes : {}) || {};
      
      const email = notes.email || paymentEntity.email;
      const phone = notes.phone || paymentEntity.contact;
      const planId = notes.planId || "starter";
      const planName = notes.planName || "Starter";
      const paymentId = paymentEntity.id;
      const orderId = paymentEntity.order_id || (linkEntity ? linkEntity.id : "N/A");
      const amount = Number((Number(paymentEntity.amount) / 100).toFixed(2)); // Convert Paisa back to INR

      // --- WEB STUDIO WALLET RECHARGE WEBHOOK PROCESSING ---
      if (notes.purpose === "web_studio_recharge" || notes.type === "web_studio_recharge") {
        const userId = notes.userId;
        if (!userId) {
          console.warn("Captured Web Studio recharge, but missing userId in notes.");
          return res.status(200).send("No userId found; transaction logged but skipped wallet recharge.");
        }

        const { supabaseAdmin } = await import("../config/supabase.js");
        if (!supabaseAdmin) {
          console.error("Webhook processing failed: Supabase admin client not initialized.");
          return res.status(500).send("Supabase admin client not initialized on backend.");
        }

        // 1. Log transaction in Supabase
        const { data: wt, error: wtErr } = await supabaseAdmin
          .from("wallet_transactions")
          .insert({
            user_id: userId,
            amount: amount,
            razorpay_order_id: paymentEntity.order_id,
            razorpay_payment_id: paymentEntity.id,
            razorpay_signature: signature,
            status: "completed"
          })
          .select()
          .single();

        if (wtErr) {
          if (wtErr.code === "23505") { // Unique constraint violation (duplicate webhook)
            console.log(`Web Studio transaction ${paymentEntity.id} already processed.`);
            return res.status(200).send("Transaction already processed.");
          }
          console.error("Failed to insert wallet_transaction into Supabase:", wtErr);
          return res.status(500).send("Failed to log transaction in Supabase.");
        }

        // 2. Log credit ledger topup
        const { error: ctErr } = await supabaseAdmin
          .from("credit_transactions")
          .insert({
            user_id: userId,
            amount: amount,
            transaction_type: "topup",
            description: `Razorpay wallet recharge (Payment ID: ${paymentEntity.id})`
          });

        if (ctErr) {
          console.error("Failed to insert credit_transaction into Supabase:", ctErr);
          return res.status(500).send("Failed to load credits into wallet.");
        }

        // 3. Upsert wallet balance in Supabase if webhook arrived before verify-studio-payment
        try {
          const { data: currentW } = await supabaseAdmin
            .from("wallet")
            .select("balance")
            .eq("user_id", userId)
            .maybeSingle();

          const existingBal = currentW?.balance ? parseFloat(currentW.balance) : 0;
          const finalBal = Math.round((existingBal + amount) * 100) / 100;

          await supabaseAdmin
            .from("wallet")
            .upsert({ user_id: userId, balance: finalBal, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
        } catch (wErr) {
          console.warn("Webhook wallet balance upsert warning:", wErr);
        }

        console.log(`Successfully completed Web Studio wallet recharge of ₹${amount} for user UUID ${userId}`);
        return res.status(200).json({ success: true, message: "Web Studio balance recharged successfully." });
      }

      if (!email) {
        console.warn(`Payment captured (${paymentId}) but no email was found in notes/entity.`);
        return res.status(200).send("No customer email found; logged but skipped fulfillment.");
      }

      const result = await fulfillOrder({ paymentId, orderId, email, phone, planId, planName, amount });
      return res.status(200).json(result);
    }

    return res.status(200).send("Unhandled event type.");
  } catch (error) {
    console.error("Webhook processing error:", error);
    return res.status(500).send("Internal Webhook Error");
  }
});

/**
 * @route POST /api/payment/create-studio-order
 * @desc Create a Razorpay Order ID for Web Studio wallet credit topups
 */
router.post("/create-studio-order", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const email = (req.user.email || "").toLowerCase().trim();
  const { amount } = req.body;
  const numAmount = Number(amount);

  if (!amount || !userId || !Number.isFinite(numAmount) || numAmount < 1) {
    return res.status(400).json({ error: "Missing or invalid checkout parameters (minimum ₹1)." });
  }

  if (numAmount > 50000) {
    return res.status(400).json({ error: "Recharge amount cannot exceed ₹50,000/- INR." });
  }

  try {
    const razorpay = getRazorpayInstance();
    const options = {
      amount: Math.round(numAmount * 100), // convert INR to paisa
      currency: "INR",
      receipt: `studio_topup_${Date.now()}`,
      notes: {
        purpose: "web_studio_recharge",
        type: "web_studio_recharge",
        userId: userId,
        email: email
      }
    };

    const order = await razorpay.orders.create(options);
    return res.status(200).json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID
    });
  } catch (error) {
    console.error("Web Studio Razorpay Order Creation Error:", error);
    return res.status(500).json({ error: error.message || "Failed to create Razorpay Order." });
  }
});

/**
 * @route POST /api/payment/verify-studio-payment
 * @desc Verify Razorpay signature + fetch authoritative captured amount from Razorpay API and credit wallet
 */
router.post("/verify-studio-payment", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !userId) {
    return res.status(400).json({ error: "Missing required verification parameters." });
  }

  try {
    // 1. Verify Razorpay HMAC Signature (timing-safe comparison)
    const secret = process.env.RAZORPAY_KEY_SECRET || "placeholder_secret";
    const generated_signature = crypto
      .createHmac("sha256", secret)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest("hex");

    const sigBuf = Buffer.from(String(razorpay_signature));
    const genBuf = Buffer.from(generated_signature);
    if (sigBuf.length !== genBuf.length || !crypto.timingSafeEqual(sigBuf, genBuf)) {
      console.warn("Payment verification failed: Signature mismatch.");
      return res.status(400).json({ error: "Signature verification failed." });
    }

    // 2. Fetch authoritative payment & order details directly from Razorpay API (never trust client req.body.amount)
    const razorpay = getRazorpayInstance();
    const payment = await razorpay.payments.fetch(razorpay_payment_id);

    if (!payment || payment.status !== "captured") {
      return res.status(400).json({ error: `Payment status is '${payment?.status || "unknown"}', expected 'captured'.` });
    }

    if (payment.order_id && payment.order_id !== razorpay_order_id) {
      return res.status(400).json({ error: "Payment order ID mismatch." });
    }

    if (payment.currency && payment.currency !== "INR") {
      return res.status(400).json({ error: "Unsupported currency." });
    }

    // Verify the order belongs to the authenticated user
    let orderOwnerId = payment.notes?.userId;
    if (!orderOwnerId) {
      const order = await razorpay.orders.fetch(razorpay_order_id);
      orderOwnerId = order?.notes?.userId;
    }
    if (orderOwnerId && orderOwnerId !== userId) {
      return res.status(403).json({ error: "Payment order does not belong to authenticated user." });
    }

    const verifiedAmount = Number((Number(payment.amount) / 100).toFixed(2));
    if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0 || verifiedAmount > 50000) {
      return res.status(400).json({ error: "Invalid payment amount reported by gateway." });
    }

    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) {
      return res.status(500).json({ error: "Supabase keys (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are not configured on your backend Render/Vercel server. Please add them in your environment variables dashboard." });
    }

    // 3. Log transaction in Supabase (unique constraint on razorpay_payment_id prevents double-credit)
    const { data: wt, error: wtErr } = await supabaseAdmin
      .from("wallet_transactions")
      .insert({
        user_id: userId,
        amount: verifiedAmount,
        razorpay_order_id: razorpay_order_id,
        razorpay_payment_id: razorpay_payment_id,
        razorpay_signature: razorpay_signature,
        status: "completed"
      })
      .select()
      .single();

    if (wtErr) {
      if (wtErr.code === "23505") { // Unique constraint violation (already processed by webhook or previous call)
        console.log(`Web Studio transaction ${razorpay_payment_id} already processed.`);
        const { data: existingW } = await supabaseAdmin
          .from("wallet")
          .select("balance")
          .eq("user_id", userId)
          .maybeSingle();
        return res.status(200).json({
          success: true,
          message: "Transaction already processed.",
          creditedAmount: verifiedAmount,
          newBalance: existingW?.balance ? parseFloat(existingW.balance) : undefined
        });
      }
      console.error("Failed to insert wallet_transaction in verification:", wtErr);
      return res.status(500).json({ error: "Failed to log transaction in database." });
    }

    // 4. Log credit ledger topup
    const { error: ctErr } = await supabaseAdmin
      .from("credit_transactions")
      .insert({
        user_id: userId,
        amount: verifiedAmount,
        transaction_type: "topup",
        description: `Razorpay wallet recharge (Payment ID: ${razorpay_payment_id})`
      });

    if (ctErr) {
      console.error("Failed to insert credit_transaction in verification:", ctErr);
      return res.status(500).json({ error: "Failed to update wallet balance in database." });
    }

    // 5. Direct wallet balance upsert via supabaseAdmin using gateway-verified amount
    let finalBal = verifiedAmount;
    try {
      const { data: currentW } = await supabaseAdmin
        .from("wallet")
        .select("balance")
        .eq("user_id", userId)
        .maybeSingle();

      const existingBal = currentW?.balance ? parseFloat(currentW.balance) : 0;
      finalBal = Math.round((existingBal + verifiedAmount) * 100) / 100;

      await supabaseAdmin
        .from("wallet")
        .upsert({ user_id: userId, balance: finalBal, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    } catch (wErr) {
      console.warn("Direct wallet update warning:", wErr);
    }

    console.log(`Successfully verified and completed Web Studio wallet recharge of ₹${verifiedAmount} for user UUID ${userId}, balance: ₹${finalBal}`);
    return res.status(200).json({
      success: true,
      message: "Payment verified and wallet credited.",
      creditedAmount: verifiedAmount,
      newBalance: finalBal
    });

  } catch (error) {
    console.error("Error verifying payment on backend:", error);
    return res.status(500).json({ error: error.message || "Verification failed." });
  }
});

// ─── Verified Export Hold & Automatic Incomplete-Export Refund System ────────
const exportSessionLocks = new Map();

function withExportSessionLock(sessionId, fn) {
  const prev = exportSessionLocks.get(sessionId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  exportSessionLocks.set(sessionId, next);
  next.finally(() => {
    if (exportSessionLocks.get(sessionId) === next) {
      exportSessionLocks.delete(sessionId);
    }
  });
  return next;
}

async function findExportHoldRow(supabaseAdmin, userId, exportSessionId) {
  const { data, error } = await supabaseAdmin
    .from("plugin_usage_logs")
    .select("id, action, details, created_at")
    .eq("user_id", userId)
    .eq("plugin_type", "export_hold")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error || !Array.isArray(data)) return null;
  return data.find((r) => r?.details?.exportSessionId === exportSessionId) || null;
}

async function verifyAndClaimUnlinkedDebitTx(supabaseAdmin, userId, expectedAmount, excludeSessionId = "") {
  const sinceIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  const { data: holds } = await supabaseAdmin
    .from("plugin_usage_logs")
    .select("details, created_at")
    .eq("user_id", userId)
    .eq("plugin_type", "export_hold")
    .gte("created_at", sinceIso)
    .limit(100);

  const claimedTxIds = new Set();
  (holds || []).forEach((h) => {
    const sid = h?.details?.exportSessionId;
    if (sid && sid !== excludeSessionId && h?.details?.debitTxId) {
      claimedTxIds.add(String(h.details.debitTxId));
    }
  });

  const { data: txs } = await supabaseAdmin
    .from("credit_transactions")
    .select("id, amount, description, created_at")
    .eq("user_id", userId)
    .eq("transaction_type", "export_debit")
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(30);

  const match = (txs || []).find((tx) => {
    if (!tx?.id || claimedTxIds.has(String(tx.id))) return false;
    return Math.abs(Number(tx.amount) - Number(expectedAmount)) < 0.02;
  });

  return match || null;
}

async function settleIncompleteHoldRefund(supabaseAdmin, { userId, holdRow, completedAmountInput, reason }) {
  const details = holdRow?.details || {};
  const exportSessionId = String(details.exportSessionId || "");
  if (!exportSessionId) {
    return { status: 400, body: { success: false, error: "Invalid export hold session." } };
  }

  if (details.status === "completed") {
    return { status: 200, body: { success: true, alreadySettled: true, status: "completed", refundedAmount: 0 } };
  }
  if (details.status === "refunded") {
    const { data: wRow } = await supabaseAdmin
      .from("wallet")
      .select("balance")
      .eq("user_id", userId)
      .maybeSingle();
    return {
      status: 200,
      body: {
        success: true,
        alreadySettled: true,
        status: "refunded",
        refundedAmount: Number(details.refundedAmount || 0),
        newBalance: wRow?.balance !== undefined ? parseFloat(wRow.balance) : undefined,
      },
    };
  }

  // Ensure the hold is backed by an authoritative export_debit transaction
  let debitTxId = details.debitTxId || null;
  if (!debitTxId) {
    const verifiedTx = await verifyAndClaimUnlinkedDebitTx(supabaseAdmin, userId, details.amount, exportSessionId);
    if (!verifiedTx) {
      return {
        status: 400,
        body: { success: false, error: "No matching wallet debit transaction found to verify this refund." },
      };
    }
    debitTxId = String(verifiedTx.id);
  }

  // Idempotency double-check against credit_transactions ledger
  const refTag = `[Ref:${exportSessionId}]`;
  const { data: existingRefunds } = await supabaseAdmin
    .from("credit_transactions")
    .select("id, amount")
    .eq("user_id", userId)
    .eq("transaction_type", "refund_credit")
    .ilike("description", `%${refTag}%`)
    .limit(1);

  if (existingRefunds && existingRefunds.length > 0) {
    const { data: wRow } = await supabaseAdmin
      .from("wallet")
      .select("balance")
      .eq("user_id", userId)
      .maybeSingle();
    return {
      status: 200,
      body: {
        success: true,
        alreadySettled: true,
        status: "refunded",
        refundedAmount: Number(existingRefunds[0].amount || 0),
        newBalance: wRow?.balance !== undefined ? parseFloat(wRow.balance) : undefined,
      },
    };
  }

  const totalAmount = Math.round(Number(details.amount || 0) * 100) / 100;
  const monotonicCompleted = Math.max(
    Number(details.completedAmount || 0),
    Math.min(totalAmount, Math.max(0, Number(completedAmountInput || 0)))
  );
  const completedAmount = Math.round(monotonicCompleted * 100) / 100;
  const refundAmount = Math.round(Math.max(0, totalAmount - completedAmount) * 100) / 100;

  if (refundAmount <= 0) {
    await supabaseAdmin
      .from("plugin_usage_logs")
      .update({
        action: "completed",
        details: {
          ...details,
          debitTxId,
          completedAmount: totalAmount,
          refundedAmount: 0,
          status: "completed",
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      })
      .eq("id", holdRow.id);

    return { status: 200, body: { success: true, status: "completed", refundedAmount: 0, completedAmount: totalAmount } };
  }

  // Step 1: Lock & mark hold as refunded FIRST to prevent concurrent duplicate refunds
  const cleanReason = String(reason || "Incomplete export (<100%)").slice(0, 180);
  const { error: lockErr } = await supabaseAdmin
    .from("plugin_usage_logs")
    .update({
      action: "refunded",
      details: {
        ...details,
        debitTxId,
        completedAmount,
        refundedAmount: refundAmount,
        status: "refunded",
        refundReason: cleanReason,
        refundedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    })
    .eq("id", holdRow.id);

  if (lockErr) {
    console.error("Failed to lock export_hold for refund:", lockErr);
    return { status: 500, body: { success: false, error: "Could not lock export hold for refund." } };
  }

  // Step 2: Credit refund back to wallet
  const { data: currentW } = await supabaseAdmin
    .from("wallet")
    .select("balance")
    .eq("user_id", userId)
    .maybeSingle();

  const existingBal = currentW?.balance ? parseFloat(currentW.balance) : 0;
  const newBalance = Math.round((existingBal + refundAmount) * 100) / 100;

  const { error: walletErr } = await supabaseAdmin
    .from("wallet")
    .upsert(
      { user_id: userId, balance: newBalance, updated_at: new Date().toISOString() },
      { onConflict: "user_id" }
    );

  if (walletErr) {
    console.error("Wallet credit failed during export refund:", walletErr);
    return { status: 500, body: { success: false, error: "Failed to credit wallet refund." } };
  }

  // Step 3: Log refund ledger entry (uses transaction_type='refund_credit' so it never inflates export counts)
  await supabaseAdmin.from("credit_transactions").insert({
    user_id: userId,
    amount: refundAmount,
    transaction_type: "refund_credit",
    description: `Auto-Refund (Incomplete <100%): ${details.description || "Production job"} — ${cleanReason} ${refTag}`,
    created_at: new Date().toISOString(),
  });

  console.log(`[FiveNest Auto-Refund] Credited ₹${refundAmount} back to user ${userId} (balance: ₹${newBalance}) for ${exportSessionId}`);
  return {
    status: 200,
    body: {
      success: true,
      status: "refunded",
      refundedAmount: refundAmount,
      completedAmount,
      newBalance,
    },
  };
}

/**
 * @route POST /api/payment/export-session/start
 * @desc Register a verified hold right after upfront credit deduction, before rendering begins
 */
router.post("/export-session/start", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const { exportSessionId, amount, description, mode, totalJobs } = req.body || {};
  const numAmount = Math.round(Number(amount) * 100) / 100;

  if (!exportSessionId || !Number.isFinite(numAmount) || numAmount <= 0) {
    return res.status(400).json({ success: false, error: "Valid exportSessionId and positive amount are required." });
  }

  try {
    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) {
      return res.status(500).json({ success: false, error: "Supabase admin client not configured." });
    }

    const result = await withExportSessionLock(String(exportSessionId), async () => {
      const existing = await findExportHoldRow(supabaseAdmin, userId, String(exportSessionId));
      if (existing) {
        return { status: 200, body: { success: true, hold: existing.details } };
      }

      const debitTx = await verifyAndClaimUnlinkedDebitTx(supabaseAdmin, userId, numAmount, String(exportSessionId));
      if (!debitTx) {
        return {
          status: 400,
          body: { success: false, error: "Matching wallet deduction transaction could not be verified yet." },
        };
      }

      const nowIso = new Date().toISOString();
      const holdDetails = {
        exportSessionId: String(exportSessionId),
        debitTxId: String(debitTx.id),
        amount: numAmount,
        completedAmount: 0,
        refundedAmount: 0,
        status: "in_progress",
        mode: String(mode || "studio"),
        totalJobs: Number(totalJobs || 1),
        description: String(description || "Web Studio Print Job").slice(0, 200),
        startedAt: nowIso,
        lastHeartbeatAt: nowIso,
        updatedAt: nowIso,
      };

      const { error: insErr } = await supabaseAdmin.from("plugin_usage_logs").insert({
        user_id: userId,
        plugin_type: "export_hold",
        action: "in_progress",
        details: holdDetails,
      });

      if (insErr) {
        return { status: 500, body: { success: false, error: insErr.message } };
      }

      return { status: 200, body: { success: true, hold: holdDetails } };
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("Error starting export hold session:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * @route POST /api/payment/export-session/checkpoint
 * @desc Update heartbeat or partial completed amount during batch/long exports
 */
router.post("/export-session/checkpoint", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const { exportSessionId, completedAmount } = req.body || {};
  if (!exportSessionId) {
    return res.status(400).json({ success: false, error: "exportSessionId is required." });
  }

  try {
    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) return res.status(500).json({ success: false, error: "Supabase admin not configured." });

    const result = await withExportSessionLock(String(exportSessionId), async () => {
      const holdRow = await findExportHoldRow(supabaseAdmin, userId, String(exportSessionId));
      if (!holdRow) {
        return { status: 404, body: { success: false, error: "Export hold not found." } };
      }
      const details = holdRow.details || {};
      if (details.status !== "in_progress") {
        return { status: 200, body: { success: true, status: details.status, hold: details } };
      }

      const totalAmount = Number(details.amount || 0);
      const nextCompleted =
        completedAmount !== undefined
          ? Math.max(Number(details.completedAmount || 0), Math.min(totalAmount, Math.max(0, Number(completedAmount) || 0)))
          : Number(details.completedAmount || 0);

      const updatedDetails = {
        ...details,
        completedAmount: Math.round(nextCompleted * 100) / 100,
        lastHeartbeatAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await supabaseAdmin
        .from("plugin_usage_logs")
        .update({ details: updatedDetails })
        .eq("id", holdRow.id);

      return { status: 200, body: { success: true, hold: updatedDetails } };
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * @route POST /api/payment/export-session/complete
 * @desc Mark export 100% completed so deducted amount is finalized
 */
router.post("/export-session/complete", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const { exportSessionId } = req.body || {};
  if (!exportSessionId) {
    return res.status(400).json({ success: false, error: "exportSessionId is required." });
  }

  try {
    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) return res.status(500).json({ success: false, error: "Supabase admin not configured." });

    const result = await withExportSessionLock(String(exportSessionId), async () => {
      const holdRow = await findExportHoldRow(supabaseAdmin, userId, String(exportSessionId));
      if (!holdRow) {
        return { status: 200, body: { success: true, status: "completed" } };
      }
      const details = holdRow.details || {};
      if (details.status === "refunded") {
        return { status: 200, body: { success: false, status: "refunded", message: "Hold was already refunded." } };
      }

      const nowIso = new Date().toISOString();
      const updatedDetails = {
        ...details,
        completedAmount: Number(details.amount || 0),
        refundedAmount: 0,
        status: "completed",
        completedAt: nowIso,
        updatedAt: nowIso,
      };

      await supabaseAdmin
        .from("plugin_usage_logs")
        .update({ action: "completed", details: updatedDetails })
        .eq("id", holdRow.id);

      return { status: 200, body: { success: true, status: "completed", hold: updatedDetails } };
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("Error completing export hold:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * @route POST /api/payment/export-session/refund
 * @desc Immediately refund uncompleted amount if export fails or stops before 100%
 */
router.post("/export-session/refund", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const { exportSessionId, completedAmount, reason } = req.body || {};

  if (!exportSessionId) {
    return res.status(400).json({ success: false, error: "exportSessionId is required." });
  }

  try {
    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) return res.status(500).json({ success: false, error: "Supabase admin client not configured." });

    const result = await withExportSessionLock(String(exportSessionId), async () => {
      const holdRow = await findExportHoldRow(supabaseAdmin, userId, String(exportSessionId));
      if (!holdRow) {
        return { status: 404, body: { success: false, error: "Export hold record not found." } };
      }

      return settleIncompleteHoldRefund(supabaseAdmin, {
        userId,
        holdRow,
        completedAmountInput: completedAmount,
        reason,
      });
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("Error refunding incomplete export session:", err);
    return res.status(500).json({ success: false, error: err.message || "Refund failed." });
  }
});

/**
 * @route POST /api/payment/export-session/recover
 * @desc Recover & refund any stuck/crashed in_progress holds (e.g. after Chrome freeze/crash)
 */
router.post("/export-session/recover", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const deadSessions = Array.isArray(req.body?.deadSessions) ? req.body.deadSessions : [];
  const deadMap = new Map(
    deadSessions
      .filter((s) => s && s.exportSessionId)
      .map((s) => [String(s.exportSessionId), s])
  );

  try {
    const { supabaseAdmin } = await import("../config/supabase.js");
    if (!supabaseAdmin) return res.status(500).json({ success: false, error: "Supabase admin client not configured." });

    const { data: openHolds } = await supabaseAdmin
      .from("plugin_usage_logs")
      .select("id, action, details, created_at")
      .eq("user_id", userId)
      .eq("plugin_type", "export_hold")
      .eq("action", "in_progress")
      .order("created_at", { ascending: false })
      .limit(20);

    const STALE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes without heartbeat/completion
    const now = Date.now();
    const recoveredRefunds = [];
    let latestBalance = undefined;

    for (const row of openHolds || []) {
      const sid = String(row?.details?.exportSessionId || "");
      if (!sid) continue;

      const deadHint = deadMap.get(sid);
      const lastBeatMs = Date.parse(row?.details?.lastHeartbeatAt || row?.details?.startedAt || row.created_at) || 0;
      const isStale = now - lastBeatMs >= STALE_TIMEOUT_MS;

      if (!deadHint && !isStale) continue;

      const settled = await withExportSessionLock(sid, async () => {
        const freshRow = await findExportHoldRow(supabaseAdmin, userId, sid);
        if (!freshRow || freshRow.details?.status !== "in_progress") return null;

        return settleIncompleteHoldRefund(supabaseAdmin, {
          userId,
          holdRow: freshRow,
          completedAmountInput: deadHint?.completedAmount ?? freshRow.details?.completedAmount ?? 0,
          reason: deadHint
            ? "Browser crashed or closed before 100% export completed"
            : "Export session timed out before 100% completion",
        });
      });

      if (settled?.body?.success && !settled.body.alreadySettled && Number(settled.body.refundedAmount) > 0) {
        recoveredRefunds.push({
          exportSessionId: sid,
          refundedAmount: settled.body.refundedAmount,
          description: row?.details?.description || "Export job",
        });
        if (settled.body.newBalance !== undefined) {
          latestBalance = settled.body.newBalance;
        }
      }
    }

    const totalRefunded = Math.round(recoveredRefunds.reduce((s, r) => s + Number(r.refundedAmount || 0), 0) * 100) / 100;
    return res.status(200).json({
      success: true,
      recoveredRefunds,
      totalRefunded,
      newBalance: latestBalance,
    });
  } catch (err) {
    console.error("Error recovering crashed export holds:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
