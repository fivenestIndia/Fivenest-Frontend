import express from "express";
import { supabaseAdmin } from "../config/supabase.js";
import mongoose from "mongoose";
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

// Define OrderStore schema in MongoDB for backup
const orderStoreSchema = new mongoose.Schema(
  {
    userId: { type: String, index: true },
    email: { type: String, index: true, lowercase: true, trim: true },
    orderStore: { type: mongoose.Schema.Types.Mixed, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const MongoOrderStore = mongoose.models.OrderStore || mongoose.model("OrderStore", orderStoreSchema);

/**
 * @route GET /api/orders/store
 * @desc Retrieve order definitions from Supabase (or MongoDB backup)
 */
router.get("/store", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const email = (req.user.email || "").toLowerCase().trim();

  if (!userId && !email) {
    return res.status(400).json({ success: false, message: "Authenticated user identity missing." });
  }

  try {
    // 1. Try Supabase via admin client
    if (supabaseAdmin && userId) {
      const { data, error } = await supabaseAdmin
        .from("plugin_usage_logs")
        .select("details, created_at")
        .eq("user_id", userId)
        .eq("plugin_type", "order_definitions")
        .order("created_at", { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0]?.details) {
        return res.status(200).json({ success: true, source: "supabase", orderStore: data[0].details });
      }
    }

    // 2. Try MongoDB backup (only if connected)
    if (mongoose.connection.readyState === 1) {
      try {
        const query = [];
        if (userId) query.push({ userId });
        if (email) query.push({ email: email.toLowerCase() });

        const doc = await MongoOrderStore.findOne({ $or: query }).sort({ updatedAt: -1 });
        if (doc && doc.orderStore) {
          return res.status(200).json({ success: true, source: "mongodb", orderStore: doc.orderStore });
        }
      } catch (mErr) {
        console.warn("MongoDB order fetch skipped:", mErr.message);
      }
    }

    return res.status(200).json({ success: true, orderStore: null });
  } catch (err) {
    console.error("Error fetching order store:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * @route POST /api/orders/store
 * @desc Save order definitions into Supabase and MongoDB
 */
router.post("/store", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const email = (req.user.email || "").toLowerCase().trim();
  const { orderStore } = req.body;

  if (!orderStore) {
    return res.status(400).json({ success: false, message: "Missing orderStore data." });
  }

  try {
    let supabaseSuccess = false;

    // 1. Save to Supabase using Admin client
    if (supabaseAdmin && userId) {
      try {
        const { error } = await supabaseAdmin.from("plugin_usage_logs").insert({
          user_id: userId,
          plugin_type: "order_definitions",
          action: "sync_orders",
          details: orderStore,
        });
        if (!error) supabaseSuccess = true;
      } catch (sbErr) {
        console.warn("Supabase admin order save warning:", sbErr);
      }
    }

    // 2. Save / Upsert to MongoDB (only if connected)
    if (mongoose.connection.readyState === 1 && (userId || email)) {
      try {
        const filter = [];
        if (userId) filter.push({ userId });
        if (email) filter.push({ email: email.toLowerCase() });

        await MongoOrderStore.findOneAndUpdate(
          { $or: filter },
          {
            userId: userId || undefined,
            email: email ? email.toLowerCase() : undefined,
            orderStore,
            updatedAt: new Date(),
          },
          { upsert: true, new: true }
        );
      } catch (mErr) {
        console.warn("MongoDB order save skipped:", mErr.message);
      }
    }

    return res.status(200).json({
      success: true,
      supabaseSaved: supabaseSuccess,
      message: "Order definitions synced to cloud database.",
    });
  } catch (err) {
    console.error("Error saving order store:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// CompanyProfile schema in MongoDB for cross-device backup
const companyProfileSchema = new mongoose.Schema(
  {
    userId: { type: String, index: true },
    email: { type: String, index: true, lowercase: true, trim: true },
    profile: { type: mongoose.Schema.Types.Mixed, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const MongoCompanyProfile = mongoose.models.CompanyProfile || mongoose.model("CompanyProfile", companyProfileSchema);

/**
 * @route GET /api/orders/company-profile
 * @desc Retrieve authenticated user's invoice CompanyProfile across devices
 */
router.get("/company-profile", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const email = (req.user.email || "").toLowerCase().trim();

  try {
    if (supabaseAdmin && userId) {
      // 1. Try dedicated company_profiles table
      const { data: cpData, error: cpErr } = await supabaseAdmin
        .from("company_profiles")
        .select("profile")
        .eq("user_id", userId)
        .maybeSingle();

      if (!cpErr && cpData?.profile) {
        return res.status(200).json({ success: true, source: "supabase_table", profile: cpData.profile });
      }

      // 2. Fallback to plugin_usage_logs if company_profiles table is not yet created
      const { data: logData, error: logErr } = await supabaseAdmin
        .from("plugin_usage_logs")
        .select("details")
        .eq("user_id", userId)
        .eq("plugin_type", "company_profile")
        .order("created_at", { ascending: false })
        .limit(1);

      if (!logErr && logData && logData.length > 0 && logData[0]?.details) {
        return res.status(200).json({ success: true, source: "supabase_logs", profile: logData[0].details });
      }
    }

    if (mongoose.connection.readyState === 1) {
      const query = [];
      if (userId) query.push({ userId });
      if (email) query.push({ email });
      if (query.length > 0) {
        const doc = await MongoCompanyProfile.findOne({ $or: query }).sort({ updatedAt: -1 });
        if (doc?.profile) {
          return res.status(200).json({ success: true, source: "mongodb", profile: doc.profile });
        }
      }
    }

    return res.status(200).json({ success: true, profile: null });
  } catch (err) {
    console.error("Error fetching company profile:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * @route POST /api/orders/company-profile
 * @desc Save authenticated user's invoice CompanyProfile to cloud for cross-device access
 */
router.post("/company-profile", requireAuth, async (req, res) => {
  const userId = req.user.id;
  const email = (req.user.email || "").toLowerCase().trim();
  const { profile } = req.body;

  if (!profile || typeof profile !== "object") {
    return res.status(400).json({ success: false, message: "Missing company profile data." });
  }

  try {
    let supabaseSaved = false;

    if (supabaseAdmin && userId) {
      const { error: cpErr } = await supabaseAdmin
        .from("company_profiles")
        .upsert({
          user_id: userId,
          email,
          profile,
          updated_at: new Date().toISOString()
        }, { onConflict: "user_id" });

      if (!cpErr) {
        supabaseSaved = true;
      } else {
        const { error: logErr } = await supabaseAdmin.from("plugin_usage_logs").insert({
          user_id: userId,
          plugin_type: "company_profile",
          action: "save_company_profile",
          details: profile,
        });
        if (!logErr) supabaseSaved = true;
      }
    }

    if (mongoose.connection.readyState === 1 && (userId || email)) {
      try {
        const filter = [];
        if (userId) filter.push({ userId });
        if (email) filter.push({ email });
        await MongoCompanyProfile.findOneAndUpdate(
          { $or: filter },
          { userId, email, profile, updatedAt: new Date() },
          { upsert: true, new: true }
        );
      } catch (mErr) {
        console.warn("MongoDB company profile save skipped:", mErr.message);
      }
    }

    return res.status(200).json({
      success: true,
      supabaseSaved,
      message: "Company profile synced across devices."
    });
  } catch (err) {
    console.error("Error saving company profile:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
