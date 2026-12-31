import crypto from "crypto";

export const PRESET_ARTWORK_BUCKET = "preset-artwork";
const STORAGE_URI_PREFIX = `sb-storage://${PRESET_ARTWORK_BUCKET}/`;
const SIGNED_URL_EXPIRY_SEC = 60 * 60 * 24 * 7; // 7 days (exceeds 3-day preset expiry)
const MIN_OFFLOAD_BASE64_CHARS = 8192; // Only offload images > ~6 KB

let bucketChecked = false;
let lastRetentionRunMs = 0;
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000; // Run auto-cleanup at most once every 6 hours
const PRESET_TTL_DAYS = 4; // 3-day validity + 1-day buffer
const EXPORT_HOLD_TTL_DAYS = 7;
const EXPORT_TRACKER_TTL_DAYS = 30;

async function ensureArtworkBucket(supabaseAdmin) {
  if (!supabaseAdmin || bucketChecked) return Boolean(supabaseAdmin);
  try {
    const { data, error } = await supabaseAdmin.storage.getBucket(PRESET_ARTWORK_BUCKET);
    if (!error && data) {
      bucketChecked = true;
      return true;
    }
    const { error: createErr } = await supabaseAdmin.storage.createBucket(PRESET_ARTWORK_BUCKET, {
      public: false,
      fileSizeLimit: 25 * 1024 * 1024,
    });
    if (!createErr || String(createErr.message || "").toLowerCase().includes("already exists")) {
      bucketChecked = true;
      return true;
    }
  } catch (err) {
    console.warn("Storage bucket check/create warning:", err?.message || err);
  }
  return false;
}

/**
 * Updates the newest row for (user_id, plugin_type) in place and prunes
 * any older duplicate snapshot rows to prevent Postgres table bloat.
 */
export async function upsertPluginLog(supabaseAdmin, { userId, pluginType, action, details }) {
  if (!supabaseAdmin || !userId || !pluginType) return false;

  try {
    const { data: existingRows, error: selErr } = await supabaseAdmin
      .from("plugin_usage_logs")
      .select("id, created_at")
      .eq("user_id", userId)
      .eq("plugin_type", pluginType)
      .order("created_at", { ascending: false })
      .limit(5);

    if (!selErr && Array.isArray(existingRows) && existingRows.length > 0) {
      const keepId = existingRows[0].id;
      const nowIso = new Date().toISOString();
      const { error: updErr } = await supabaseAdmin
        .from("plugin_usage_logs")
        .update({
          action,
          details,
          created_at: nowIso,
        })
        .eq("id", keepId);

      // Prune ALL older duplicate rows for this (user_id, plugin_type) asynchronously
      supabaseAdmin
        .from("plugin_usage_logs")
        .delete()
        .eq("user_id", userId)
        .eq("plugin_type", pluginType)
        .neq("id", keepId)
        .then(() => {})
        .catch(() => {});

      if (!updErr) return true;
    }

    const { error: insErr } = await supabaseAdmin.from("plugin_usage_logs").insert({
      user_id: userId,
      plugin_type: pluginType,
      action,
      details,
    });

    return !insErr;
  } catch (err) {
    console.warn(`upsertPluginLog warning (${pluginType}):`, err?.message || err);
    return false;
  }
}

/**
 * Automatic TTL retention cleanup so plugin_usage_logs and preset-artwork bucket
 * never grow unbounded over time. Safe to call frequently (throttled to once per 6h).
 */
export async function runAutomaticRetentionCleanup(supabaseAdmin, force = false) {
  if (!supabaseAdmin) return { skipped: true };
  const now = Date.now();
  if (!force && now - lastRetentionRunMs < RETENTION_INTERVAL_MS) {
    return { skipped: true };
  }
  lastRetentionRunMs = now;

  const summary = {
    expiredPresetsDeleted: false,
    oldHoldsDeleted: false,
    oldTrackerDeleted: false,
    expiredStorageFilesDeleted: 0,
  };

  try {
    const presetCutoff = new Date(now - PRESET_TTL_DAYS * 86400_000).toISOString();
    const holdCutoff = new Date(now - EXPORT_HOLD_TTL_DAYS * 86400_000).toISOString();
    const trackerCutoff = new Date(now - EXPORT_TRACKER_TTL_DAYS * 86400_000).toISOString();

    // 1. Delete expired design_presets (> 4 days)
    const { error: pErr } = await supabaseAdmin
      .from("plugin_usage_logs")
      .delete()
      .eq("plugin_type", "design_presets")
      .lt("created_at", presetCutoff);
    if (!pErr) summary.expiredPresetsDeleted = true;

    // 2. Delete settled export_hold rows (> 7 days; financial ledger stays in credit_transactions)
    const { error: hErr } = await supabaseAdmin
      .from("plugin_usage_logs")
      .delete()
      .eq("plugin_type", "export_hold")
      .in("action", ["completed", "refunded"])
      .lt("created_at", holdCutoff);
    if (!hErr) summary.oldHoldsDeleted = true;

    // 3. Delete old export_tracker telemetry (> 30 days)
    const { error: tErr } = await supabaseAdmin
      .from("plugin_usage_logs")
      .delete()
      .eq("plugin_type", "export_tracker")
      .lt("created_at", trackerCutoff);
    if (!tErr) summary.oldTrackerDeleted = true;

    // 4. Clean up expired artwork files inside preset-artwork Storage bucket (> 4 days old)
    const bucketReady = await ensureArtworkBucket(supabaseAdmin);
    if (bucketReady) {
      const { data: folders } = await supabaseAdmin.storage.from(PRESET_ARTWORK_BUCKET).list("", { limit: 100 });
      const stalePaths = [];
      for (const entry of folders || []) {
        if (!entry?.name) continue;
        // User folders contain hashed artwork files
        const { data: files } = await supabaseAdmin.storage
          .from(PRESET_ARTWORK_BUCKET)
          .list(entry.name, { limit: 100 });
        for (const f of files || []) {
          const ts = Date.parse(f?.created_at || f?.updated_at || "");
          if (ts && now - ts > PRESET_TTL_DAYS * 86400_000) {
            stalePaths.push(`${entry.name}/${f.name}`);
          }
        }
      }
      if (stalePaths.length > 0) {
        const { error: remErr } = await supabaseAdmin.storage
          .from(PRESET_ARTWORK_BUCKET)
          .remove(stalePaths.slice(0, 200));
        if (!remErr) summary.expiredStorageFilesDeleted = Math.min(stalePaths.length, 200);
      }
    }
  } catch (err) {
    console.warn("Automatic retention cleanup warning:", err?.message || err);
  }

  return summary;
}

function normalizeSignedStorageUrl(val) {
  if (typeof val !== "string") return val;
  const marker = `/storage/v1/object/sign/${PRESET_ARTWORK_BUCKET}/`;
  const idx = val.indexOf(marker);
  if (idx !== -1) {
    const pathAndQuery = val.slice(idx + marker.length);
    const cleanPath = decodeURIComponent(pathAndQuery.split("?")[0]);
    if (cleanPath) return `${STORAGE_URI_PREFIX}${cleanPath}`;
  }
  return val;
}

function parseDataImageUri(uri) {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s.exec(uri);
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  const base64Data = match[2];
  let ext = "png";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) ext = "jpg";
  else if (contentType.includes("webp")) ext = "webp";
  else if (contentType.includes("svg")) ext = "svg";
  return { contentType, ext, base64Data };
}

/**
 * Recursively walks preset objects, uploads base64 artwork (> ~6 KB) to Supabase Storage,
 * deduplicates identical images via sha256 hash, and replaces raw base64 with compact sb-storage:// refs.
 */
export async function offloadPresetArtworkToStorage(supabaseAdmin, userId, presets) {
  if (!Array.isArray(presets) || !userId || !supabaseAdmin) return presets;

  const bucketReady = await ensureArtworkBucket(supabaseAdmin);
  const uploadCache = new Map();

  async function transformValue(val) {
    if (typeof val === "string") {
      const normalized = normalizeSignedStorageUrl(val);
      if (normalized !== val) return normalized;

      if (bucketReady && val.startsWith("data:image/") && val.length >= MIN_OFFLOAD_BASE64_CHARS) {
        const parsed = parseDataImageUri(val);
        if (!parsed) return val;

        try {
          const buf = Buffer.from(parsed.base64Data, "base64");
          if (buf.length === 0) return val;
          const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24);
          const objectPath = `${userId}/${hash}.${parsed.ext}`;
          const refUri = `${STORAGE_URI_PREFIX}${objectPath}`;

          if (uploadCache.has(hash)) return uploadCache.get(hash);

          const { error: upErr } = await supabaseAdmin.storage
            .from(PRESET_ARTWORK_BUCKET)
            .upload(objectPath, buf, {
              contentType: parsed.contentType,
              cacheControl: "604800",
              upsert: true,
            });

          if (!upErr) {
            uploadCache.set(hash, refUri);
            return refUri;
          }
        } catch {
          // Fall back to original data URL if upload fails
        }
      }
      return val;
    }

    if (Array.isArray(val)) {
      const next = [];
      for (const item of val) {
        next.push(await transformValue(item));
      }
      return next;
    }

    if (val && typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = await transformValue(v);
      }
      return out;
    }

    return val;
  }

  return transformValue(presets);
}

/**
 * Resolves compact sb-storage://preset-artwork/... references inside presets into
 * 7-day signed HTTPS URLs for client canvas rendering.
 */
export async function resolvePresetStorageUrls(supabaseAdmin, presets, userId = "") {
  if (!Array.isArray(presets) || !supabaseAdmin) return presets;

  const pathsSet = new Set();
  function collectPaths(val) {
    if (typeof val === "string") {
      if (val.startsWith(STORAGE_URI_PREFIX)) {
        const relPath = val.slice(STORAGE_URI_PREFIX.length);
        if (!userId || relPath.startsWith(`${userId}/`)) {
          pathsSet.add(relPath);
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      val.forEach(collectPaths);
      return;
    }
    if (val && typeof val === "object") {
      Object.values(val).forEach(collectPaths);
    }
  }
  collectPaths(presets);

  if (pathsSet.size === 0) return presets;

  const paths = Array.from(pathsSet);
  const signedMap = new Map();

  try {
    const { data, error } = await supabaseAdmin.storage
      .from(PRESET_ARTWORK_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_EXPIRY_SEC);

    if (!error && Array.isArray(data)) {
      data.forEach((entry, idx) => {
        const origPath = entry?.path || paths[idx];
        if (origPath && entry?.signedUrl) {
          signedMap.set(`${STORAGE_URI_PREFIX}${origPath}`, entry.signedUrl);
        }
      });
    }
  } catch (err) {
    console.warn("Signed URL resolution warning:", err?.message || err);
  }

  if (signedMap.size === 0) return presets;

  function applySigned(val) {
    if (typeof val === "string") {
      return signedMap.get(val) || val;
    }
    if (Array.isArray(val)) {
      return val.map(applySigned);
    }
    if (val && typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = applySigned(v);
      }
      return out;
    }
    return val;
  }

  return applySigned(presets);
}
