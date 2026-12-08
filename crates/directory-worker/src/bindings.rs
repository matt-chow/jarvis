//! Binding and variable names; must match wrangler.toml / .dev.vars.

pub const ASSETS: &str = "ASSETS";
pub const DB: &str = "DB";
pub const FILES: &str = "FILES";
/// Secret: one-time owner setup token (≥ 32 chars).
pub const SETUP_TOKEN: &str = "DIRECTORY_SETUP_TOKEN";
/// Var: WebAuthn relying party id (the app's hostname, e.g. `localhost`).
pub const RP_ID: &str = "DIRECTORY_RP_ID";
/// Var: comma-separated exact origins allowed to sign in and send cookie-authenticated writes.
pub const ORIGINS: &str = "DIRECTORY_ORIGINS";
/// Secret (optional): VAPID private key for Web Push, base64url P-256 scalar
/// (`node scripts/vapid-keys.mjs`). Unset = notifications "not configured".
pub const VAPID_PRIVATE_KEY: &str = "VAPID_PRIVATE_KEY";
/// Var (optional): VAPID contact, `mailto:` or `https://` (default: the first https origin).
pub const VAPID_SUBJECT: &str = "VAPID_SUBJECT";
/// Var (local smoke only): an extra push endpoint origin to accept. Never set when deployed.
pub const PUSH_TEST_ORIGIN: &str = "DIRECTORY_PUSH_TEST_ORIGIN";
