//! Directory Worker entry point.
//!
//! Only `/api/*` reaches this code (see `run_worker_first` in wrangler.toml);
//! everything else is served by Workers Static Assets. This crate is a thin
//! adapter: domain rules live in `directory-core`.

use worker::*;

mod bindings;
mod d1;
mod entropy;
mod http;
mod push;
mod r2;
mod zone;

use http::{
    auth, automations, backup, blocks, budget, categories, diagnostics, events, export, files,
    habits, health, inbox, journal, library, links, listen, mcp, messages, music, notes,
    notifications, oauth, preferences, projects, reminders, search, tasks, together,
};

/// Cron (every minute, wrangler.toml `[triggers]`): reminder alerts (D-049).
#[event(scheduled)]
async fn scheduled(_event: ScheduledEvent, env: Env, _ctx: ScheduleContext) {
    if let Err(e) = push::scheduled(&env).await {
        console_error!("scheduled run failed: {e}");
    }
}

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    let path = req.path();
    if path == "/mcp" {
        return mcp::handle(req, env).await;
    }
    if path.starts_with("/oauth/") || path.starts_with("/.well-known/") {
        // OAuth for MCP assistants (D-055): public by design, like sign-in.
        return Router::new()
            .get_async(
                "/.well-known/oauth-protected-resource",
                oauth::protected_resource,
            )
            .get_async(
                "/.well-known/oauth-protected-resource/mcp",
                oauth::protected_resource,
            )
            .get_async(
                "/.well-known/oauth-authorization-server",
                oauth::server_metadata,
            )
            .post_async("/oauth/register", oauth::register)
            .get_async("/oauth/authorize", oauth::authorize)
            .post_async("/oauth/token", oauth::token)
            .post_async("/oauth/revoke", oauth::revoke)
            .or_else_any_method_async("/*rest", |_, _| async { http::error(404, "not_found") })
            .run(req, env)
            .await;
    }
    if !path.starts_with("/api/") {
        // Defensive fallback if routing config changes: hand off to assets.
        return env.assets(bindings::ASSETS)?.fetch_request(req).await;
    }
    route(req, env).await
}

/// The REST API. `/mcp` dispatches tool calls through here with the assistant's
/// own token, so every tool gets the same auth and scope checks as REST.
pub async fn route(req: Request, env: Env) -> Result<Response> {
    Router::new()
        .get_async("/api/v1/health", health::health)
        // Identity
        .get_async("/api/v1/auth/session", auth::session)
        .post_async("/api/v1/auth/setup/options", auth::setup_options)
        .post_async("/api/v1/auth/setup/verify", auth::setup_verify)
        .post_async("/api/v1/auth/login/options", auth::login_options)
        .post_async("/api/v1/auth/login/verify", auth::login_verify)
        .post_async("/api/v1/auth/logout", auth::logout)
        .get_async("/api/v1/auth/passkeys", auth::list_passkeys)
        .post_async("/api/v1/auth/passkeys/options", auth::add_passkey_options)
        .post_async("/api/v1/auth/passkeys/verify", auth::add_passkey_verify)
        .delete_async("/api/v1/auth/passkeys/:id", auth::delete_passkey)
        .get_async("/api/v1/auth/tokens", auth::list_tokens)
        .post_async("/api/v1/auth/tokens", auth::create_token)
        .delete_async("/api/v1/auth/tokens/:id", auth::delete_token)
        // Connected assistants (D-055): consent and grants, sessions only.
        .get_async("/api/v1/oauth/authorize", oauth::consent)
        .post_async("/api/v1/oauth/approve", oauth::approve)
        .get_async("/api/v1/oauth/grants", oauth::grants)
        .delete_async("/api/v1/oauth/grants/:id", oauth::revoke_grant)
        .get_async("/api/v1/auth/invites", auth::list_invites)
        .post_async("/api/v1/auth/invites", auth::create_invite)
        .delete_async("/api/v1/auth/invites/:id", auth::revoke_invite)
        .post_async("/api/v1/auth/join/options", auth::join_options)
        .post_async("/api/v1/auth/join/verify", auth::join_verify)
        .get_async("/api/v1/auth/members", auth::list_members)
        .delete_async("/api/v1/auth/members/:id", auth::remove_member)
        // JARVIS
        // Library (reading progress for PDF/ePub files)
        .get_async("/api/v1/library", library::list)
        .put_async("/api/v1/library/:file_id/progress", library::update)
        .delete_async("/api/v1/library/:file_id/progress", library::clear)
        // Search
        .get_async("/api/v1/search", search::search)
        // Data export
        .get_async("/api/v1/export", export::export)
        // Links
        .get_async("/api/v1/links", links::list)
        .post_async("/api/v1/links", links::create)
        .delete_async("/api/v1/links/:id", links::delete)
        // Automations
        .get_async("/api/v1/automations", automations::list)
        .post_async("/api/v1/automations", automations::create)
        .patch_async("/api/v1/automations/:id", automations::update)
        .delete_async("/api/v1/automations/:id", automations::delete)
        // Restore from an export (D-025)
        .post_async("/api/v1/import/:kind", backup::import)
        // Client error reports (D-027)
        .get_async("/api/v1/diagnostics/errors", diagnostics::list)
        .post_async("/api/v1/diagnostics/errors", diagnostics::report)
        .delete_async("/api/v1/diagnostics/errors", diagnostics::clear)
        // Categories (tasks and reminders, D-049)
        .get_async("/api/v1/categories", categories::list)
        .post_async("/api/v1/categories", categories::create)
        .patch_async("/api/v1/categories/:id", categories::update)
        .delete_async("/api/v1/categories/:id", categories::delete)
        .put_async("/api/v1/tasks/:id/categories", categories::set_task)
        // Budget (D-050)
        .get_async("/api/v1/budget", budget::load)
        .put_async("/api/v1/budget/settings", budget::settings)
        .post_async("/api/v1/budget/import", budget::import)
        .post_async("/api/v1/budget/templates/:id/post", budget::post)
        .post_async("/api/v1/budget/:kind", budget::create)
        .put_async("/api/v1/budget/:kind/:id", budget::replace)
        .delete_async("/api/v1/budget/:kind/:id", budget::delete)
        // Reminders (D-049)
        .get_async("/api/v1/reminders", reminders::list)
        .post_async("/api/v1/reminders", reminders::create)
        .get_async("/api/v1/reminders/agenda", reminders::agenda)
        .get_async("/api/v1/reminders/:id", reminders::get)
        .patch_async("/api/v1/reminders/:id", reminders::update)
        .delete_async("/api/v1/reminders/:id", reminders::delete)
        .post_async("/api/v1/reminders/:id/restore", reminders::restore)
        .post_async("/api/v1/reminders/:id/complete", reminders::complete)
        .post_async("/api/v1/reminders/:id/uncomplete", reminders::uncomplete)
        .post_async("/api/v1/reminders/:id/snooze", reminders::snooze)
        .get_async("/api/v1/reminders/:id/history", reminders::history)
        .get_async("/api/v1/reminder-lists", reminders::lists)
        .post_async("/api/v1/reminder-lists", reminders::create_list)
        .patch_async("/api/v1/reminder-lists/:id", reminders::update_list)
        .delete_async("/api/v1/reminder-lists/:id", reminders::delete_list)
        // Notifications (D-049)
        .get_async("/api/v1/notifications/config", notifications::config)
        .get_async(
            "/api/v1/notifications/subscriptions",
            notifications::devices,
        )
        .post_async(
            "/api/v1/notifications/subscriptions",
            notifications::register,
        )
        .delete_async(
            "/api/v1/notifications/subscriptions/:id",
            notifications::remove,
        )
        .post_async("/api/v1/notifications/test", notifications::test)
        .post_async("/api/v1/notifications/claim", notifications::claim)
        .post_async(
            "/api/v1/notifications/deliveries/:id/ack",
            notifications::ack,
        )
        .get_async("/api/v1/notifications/history", notifications::history)
        // Calendar
        .get_async("/api/v1/events", events::list)
        .post_async("/api/v1/events", events::create)
        .get_async("/api/v1/events/agenda", events::agenda)
        .patch_async("/api/v1/events/:id", events::update)
        .post_async("/api/v1/events/:id/split", events::split)
        .delete_async("/api/v1/events/:id", events::delete)
        .get_async("/api/v1/blocks", blocks::list)
        .post_async("/api/v1/blocks", blocks::create)
        .patch_async("/api/v1/blocks/:id", blocks::update)
        .delete_async("/api/v1/blocks/:id", blocks::delete)
        // Habits
        .get_async("/api/v1/habits", habits::list)
        .post_async("/api/v1/habits", habits::create)
        .patch_async("/api/v1/habits/:id", habits::update)
        .delete_async("/api/v1/habits/:id", habits::delete)
        .put_async("/api/v1/habits/:id/checkins/:date", habits::check)
        .delete_async("/api/v1/habits/:id/checkins/:date", habits::uncheck)
        // Partner chat and comments (D-057)
        .get_async("/api/v1/messages", messages::list)
        .post_async("/api/v1/messages", messages::send)
        .post_async("/api/v1/messages/read", messages::read)
        .get_async("/api/v1/messages/unread", messages::unread)
        // Inbox
        .get_async("/api/v1/inbox", inbox::list)
        .post_async("/api/v1/inbox", inbox::capture)
        .delete_async("/api/v1/inbox/:id", inbox::delete)
        .post_async("/api/v1/inbox/:id/triage", inbox::triage)
        // Journal
        .get_async("/api/v1/journal", journal::list)
        .get_async("/api/v1/journal/:date", journal::get)
        .put_async("/api/v1/journal/:date", journal::put)
        .delete_async("/api/v1/journal/:date", journal::delete)
        // Listen Together (D-058)
        .get_async("/api/v1/listen", listen::get)
        .put_async("/api/v1/listen", listen::change)
        .get_async("/api/v1/listen/files/:id/content", listen::content)
        // Music (audio streams from /files/:id/content)
        .get_async("/api/v1/music", music::library)
        .post_async("/api/v1/music/playlists", music::create)
        .patch_async("/api/v1/music/playlists/:id", music::update)
        .delete_async("/api/v1/music/playlists/:id", music::delete)
        // Notes
        .get_async("/api/v1/notes", notes::list)
        .post_async("/api/v1/notes", notes::create)
        .get_async("/api/v1/notes/:id", notes::get)
        .get_async("/api/v1/notes/:id/backlinks", notes::backlinks)
        .patch_async("/api/v1/notes/:id", notes::update)
        .delete_async("/api/v1/notes/:id", notes::delete)
        // Preferences
        .get_async("/api/v1/preferences", preferences::get)
        .patch_async("/api/v1/preferences", preferences::update)
        // Projects
        .get_async("/api/v1/projects", projects::list)
        .post_async("/api/v1/projects", projects::create)
        .get_async("/api/v1/projects/:id", projects::get)
        .patch_async("/api/v1/projects/:id", projects::update)
        .delete_async("/api/v1/projects/:id", projects::delete)
        // Tasks
        .get_async("/api/v1/tasks", tasks::list)
        .post_async("/api/v1/tasks", tasks::create)
        .get_async("/api/v1/tasks/plan", tasks::plan)
        .get_async("/api/v1/tasks/:id", tasks::get)
        .patch_async("/api/v1/tasks/:id", tasks::update)
        .delete_async("/api/v1/tasks/:id", tasks::delete)
        // Together (D-052): sharing by proposal between the two members
        .get_async("/api/v1/together", together::overview)
        .get_async("/api/v1/together/shares", together::mine)
        .post_async("/api/v1/together/proposals", together::propose)
        .post_async("/api/v1/together/proposals/:id/accept", together::accept)
        .post_async("/api/v1/together/proposals/:id/decline", together::decline)
        .post_async(
            "/api/v1/together/proposals/:id/withdraw",
            together::withdraw,
        )
        .post_async("/api/v1/together/proposals/:id/counter", together::counter)
        .post_async("/api/v1/together/tasks/:id/status", together::task_status)
        .put_async("/api/v1/together/timezone", together::set_timezone)
        .get_async("/api/v1/together/busy", together::busy)
        .get_async("/api/v1/together/slots", together::find_slots)
        .get_async("/api/v1/together/rhythm", together::rhythm)
        .put_async("/api/v1/together/rhythm", together::set_rhythm)
        .get_async("/api/v1/together/jar", together::jar)
        .post_async("/api/v1/together/jar", together::add_to_jar)
        .post_async("/api/v1/together/jar/:id", together::jar_step)
        .delete_async("/api/v1/together/jar/:id", together::jar_delete)
        .get_async("/api/v1/together/ledger", together::ledger)
        .post_async("/api/v1/together/settlements", together::settle)
        .put_async(
            "/api/v1/together/visibility/:kind/:id",
            together::set_visibility,
        )
        .put_async("/api/v1/together/assign/:kind/:id", together::assign)
        .patch_async("/api/v1/together/items/:kind/:id", together::edit_joint)
        .get_async("/api/v1/privacy/migration", together::privacy_summary)
        .post_async("/api/v1/privacy/migration", together::privacy_migrate)
        .post_async(
            "/api/v1/privacy/migration/rollback",
            together::privacy_rollback,
        )
        .post_async("/api/v1/privacy/bulk", together::privacy_bulk)
        // Files: metadata in D1, content streamed via R2
        .get_async("/api/v1/files", files::list)
        .post_async("/api/v1/files", files::upload)
        .get_async("/api/v1/files/usage", files::usage)
        .get_async("/api/v1/files/:id/content", files::content)
        .patch_async("/api/v1/files/:id", files::update)
        .delete_async("/api/v1/files/:id", files::delete)
        .or_else_any_method_async("/api/*rest", |_, _| async { http::error(404, "not_found") })
        .run(req, env)
        .await
}
