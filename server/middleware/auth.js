import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

export const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'fivenest.india@gmail.com').toLowerCase().trim();
const OWNER_USER_ID = (process.env.OWNER_USER_ID || '').trim();

const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const supabaseAdmin = (supabaseUrl && supabaseServiceKey)
  ? createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    })
  : null;

/**
 * Checks whether an authenticated Supabase user object belongs strictly to the exclusive owner account.
 */
export const isOwnerUser = (user) => {
  if (!user || !user.email) return false;
  const cleanEmail = user.email.toLowerCase().trim();
  if (cleanEmail !== OWNER_EMAIL) return false;
  if (OWNER_USER_ID && user.id !== OWNER_USER_ID) return false;

  const isGoogleOAuth = user.app_metadata?.provider === 'google' ||
    (Array.isArray(user.app_metadata?.providers) && user.app_metadata.providers.includes('google'));
  const isVerifiedEmail = Boolean(user.email_confirmed_at || user.confirmed_at || isGoogleOAuth);
  return isVerifiedEmail;
};

/**
 * Decode verified JWT payload claims safely (after supabaseAdmin.auth.getUser verification).
 */
export const decodeJwtClaims = (token) => {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(base64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
};

/**
 * Middleware to verify Supabase JWT bearer token
 * Extracts user from token and attaches to req.user
 */
export const requireAuth = async (req, res, next) => {
  try {
    if (!supabaseAdmin) {
      return res.status(500).json({ error: 'Authentication service is not configured on the server.' });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }

    req.user = user;
    req.authToken = token;
    req.jwtClaims = decodeJwtClaims(token);
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    return res.status(500).json({ error: 'Authentication service error.' });
  }
};

/**
 * Middleware restricting endpoint strictly to the verified exclusive owner account (fivenest.india@gmail.com).
 * Also enforces AAL2 (TOTP MFA) when ENFORCE_OWNER_MFA=true in server environment.
 */
export const requireOwner = async (req, res, next) => {
  await requireAuth(req, res, () => {
    if (!isOwnerUser(req.user)) {
      return res.status(403).json({
        error: `Access denied. Only verified owner account (${OWNER_EMAIL}) is authorized.`
      });
    }
    if (process.env.ENFORCE_OWNER_MFA === 'true' && req.jwtClaims?.aal !== 'aal2') {
      return res.status(403).json({
        code: 'MFA_REQUIRED',
        error: '2FA verification (Authenticator App code) is required for owner actions.'
      });
    }
    next();
  });
};

/**
 * Log privileged owner actions across devices (stores in admin_audit_logs with plugin_usage_logs fallback).
 */
export const logAdminAudit = async (req, action, target = '', details = {}) => {
  if (!supabaseAdmin || !req?.user) return;
  try {
    const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '';
    const ipAddress = String(rawIp).split(',')[0].trim();
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);
    const actorEmail = (req.user.email || OWNER_EMAIL).toLowerCase().trim();

    const { error } = await supabaseAdmin.from('admin_audit_logs').insert({
      actor_user_id: req.user.id,
      actor_email: actorEmail,
      action,
      target: String(target || ''),
      details,
      ip_address: ipAddress,
      user_agent: userAgent,
      created_at: new Date().toISOString()
    });

    if (error) {
      // Graceful fallback into plugin_usage_logs if admin_audit_logs table is not yet migrated
      await supabaseAdmin.from('plugin_usage_logs').insert({
        user_id: req.user.id,
        plugin_type: 'admin_audit_log',
        action,
        details: {
          actor_email: actorEmail,
          target: String(target || ''),
          details,
          ip_address: ipAddress,
          user_agent: userAgent,
          created_at: new Date().toISOString()
        }
      });
    }
  } catch (err) {
    console.warn('Admin audit log warning:', err?.message || err);
  }
};

/**
 * Optional auth - attaches user if token present, but doesn't block
 */
export const optionalAuth = async (req, res, next) => {
  try {
    if (supabaseAdmin) {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        if (token) {
          const { data: { user } } = await supabaseAdmin.auth.getUser(token);
          if (user) req.user = user;
        }
      }
    }
    next();
  } catch (err) {
    next();
  }
};

