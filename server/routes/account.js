import express from "express";
import mongoose from "mongoose";
import { supabaseAdmin } from "../config/supabase.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

/**
 * Shared handler to permanently delete the authenticated user's account and all associated data.
 */
async function handleDeleteAccount(req, res) {
  const userId = req.user?.id;
  const email = (req.user?.email || "").toLowerCase().trim();
  const confirmText = String(req.body?.confirmText || "").trim().toUpperCase();
  const confirmEmail = String(req.body?.confirmEmail || "").toLowerCase().trim();

  if (!userId) {
    return res.status(401).json({ success: false, error: "Authenticated user ID missing." });
  }

  if (confirmText !== "DELETE") {
    return res.status(400).json({
      success: false,
      error: 'Please type "DELETE" to confirm permanent account deletion.',
    });
  }

  if (confirmEmail && email && confirmEmail !== email) {
    return res.status(400).json({
      success: false,
      error: "Confirmation email does not match the signed-in account.",
    });
  }

  if (!supabaseAdmin) {
    return res.status(500).json({
      success: false,
      error: "Supabase Admin client is not configured on the server.",
    });
  }

  try {
    const deletionSummary = {
      supabaseTablesCleared: [],
      mongoCollectionsCleared: [],
      authUserDeleted: false,
    };

    // 1. Delete user data across Supabase application tables (ignoring missing optional tables)
    const userIdTables = [
      { table: "plugin_usage_logs", column: "user_id" },
      { table: "company_profiles", column: "user_id" },
      { table: "credit_transactions", column: "user_id" },
      { table: "wallet_transactions", column: "user_id" },
      { table: "wallet", column: "user_id" },
      { table: "profiles", column: "id" },
    ];

    for (const { table, column } of userIdTables) {
      try {
        const { error } = await supabaseAdmin.from(table).delete().eq(column, userId);
        if (!error) {
          deletionSummary.supabaseTablesCleared.push(table);
        } else {
          console.warn(`Supabase delete skip (${table}):`, error.message);
        }
      } catch (tErr) {
        console.warn(`Supabase delete error (${table}):`, tErr.message);
      }
    }

    // Also clear any email-indexed legacy rows if present
    if (email) {
      for (const table of ["company_profiles", "trial_claims"]) {
        try {
          await supabaseAdmin.from(table).delete().eq("email", email);
        } catch {
          // Optional table / column
        }
      }
    }

    // 2. Delete user backup records in MongoDB (if connected)
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      const orFilter = [{ userId }];
      if (email) orFilter.push({ email });

      for (const collName of ["orderstores", "companyprofiles"]) {
        try {
          const exists = await mongoose.connection.db
            .listCollections({ name: collName })
            .toArray();
          if (exists.length > 0) {
            await mongoose.connection.db.collection(collName).deleteMany({ $or: orFilter });
            deletionSummary.mongoCollectionsCleared.push(collName);
          }
        } catch (mErr) {
          console.warn(`Mongo cleanup skip (${collName}):`, mErr.message);
        }
      }
    }

    // 3. Delete Supabase Auth user permanently
    const { error: authDeleteErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (authDeleteErr) {
      console.error("Failed to delete Supabase Auth user:", authDeleteErr);
      return res.status(500).json({
        success: false,
        error: authDeleteErr.message || "Failed to delete authentication account.",
      });
    }

    deletionSummary.authUserDeleted = true;

    return res.status(200).json({
      success: true,
      message: "Your FiveNest account and all associated data have been permanently deleted.",
      deletionSummary,
    });
  } catch (err) {
    console.error("Delete account failure:", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Unexpected error deleting account.",
    });
  }
}

router.post("/delete", requireAuth, handleDeleteAccount);
router.delete("/", requireAuth, handleDeleteAccount);

export default router;
