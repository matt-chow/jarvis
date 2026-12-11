//! Remote MCP server (Streamable HTTP, JSON responses) for Claude and
//! ChatGPT (D-055). Each tool is one call to the REST API, made inside the
//! Worker with the assistant's own bearer token, so it passes the same
//! `authenticate` guard, the same route allowlist (`oauth::allows`), and the
//! same validation and sharing rules as the app. An edit to something shared
//! becomes a proposal the partner approves in the app; no tool can approve.

use super::oauth;
use super::{error, json};
use crate::try_or_respond;
use directory_core::identity::AuthMethod;
use serde::Deserialize;
use serde_json::{json as j, Map, Value};
use worker::{Env, Headers, Method, Request, RequestInit, Response, Result};

const PROTOCOLS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_BODY: usize = 256 * 1024;
/// Tool output beyond this is cut so one call can't flood the conversation.
const MAX_TEXT: usize = 60_000;

struct Tool {
    name: &'static str,
    description: &'static str,
    verb: Method,
    /// `{id}` is filled from the `id` argument.
    path: &'static str,
    write: bool,
    /// JSON Schema properties (an object literal), and the required keys.
    props: fn() -> Value,
    required: &'static [&'static str],
}

fn none() -> Value {
    j!({})
}

const DATE: &str = "YYYY-MM-DD";

/// The three contexts (D-063). Leave it out to use the person's default.
fn visibility() -> Value {
    j!({"type": "string", "enum": ["private", "visible", "together"], "description": "private: only me; visible: my partner can see it; together: we both own it (a joint event waits for my partner's approval)."})
}

fn tools() -> Vec<Tool> {
    use Method::*;
    vec![
        Tool {
            name: "list_tasks",
            description: "List my tasks. status: open (default), closed, or all.",
            verb: Get,
            path: "/api/v1/tasks",
            write: false,
            props: || j!({"status": {"type": "string", "enum": ["open", "closed", "all"]}}),
            required: &[],
        },
        Tool {
            name: "get_agenda",
            description: "My calendar events between two dates (inclusive), with times in my zone.",
            verb: Get,
            path: "/api/v1/events/agenda",
            write: false,
            props: || j!({"from": {"type": "string", "description": DATE}, "to": {"type": "string", "description": DATE}}),
            required: &["from", "to"],
        },
        Tool {
            name: "list_reminders",
            description: "List my reminders.",
            verb: Get,
            path: "/api/v1/reminders",
            write: false,
            props: none,
            required: &[],
        },
        Tool {
            name: "search",
            description: "Search my tasks, notes, events, reminders, projects, and files by words.",
            verb: Get,
            path: "/api/v1/search",
            write: false,
            props: || j!({"q": {"type": "string"}}),
            required: &["q"],
        },
        Tool {
            name: "get_note",
            description: "Read one note by id (ids come from search).",
            verb: Get,
            path: "/api/v1/notes/{id}",
            write: false,
            props: || j!({"id": {"type": "string"}}),
            required: &["id"],
        },
        Tool {
            name: "list_projects",
            description: "List my projects.",
            verb: Get,
            path: "/api/v1/projects",
            write: false,
            props: none,
            required: &[],
        },
        Tool {
            name: "together_overview",
            description: "What I share with my partner: shared tasks and events, proposals waiting for either of us, and both time zones.",
            verb: Get,
            path: "/api/v1/together",
            write: false,
            props: none,
            required: &[],
        },
        Tool {
            name: "find_time_together",
            description: "Times my partner and I are both free between two dates (at most 31 days apart). Partner event titles are never shown.",
            verb: Get,
            path: "/api/v1/together/slots",
            write: false,
            props: || j!({"from": {"type": "string", "description": DATE}, "to": {"type": "string", "description": DATE}, "minutes": {"type": "integer", "minimum": 15, "maximum": 720}}),
            required: &["from", "to"],
        },
        Tool {
            name: "budget_overview",
            description: "My budget: categories, this period's spending, goals, and what is shared with my partner.",
            verb: Get,
            path: "/api/v1/budget",
            write: false,
            props: none,
            required: &[],
        },
        Tool {
            name: "create_task",
            description: "Add a task.",
            verb: Post,
            path: "/api/v1/tasks",
            write: true,
            props: || j!({
                "title": {"type": "string"},
                "notes": {"type": "string"},
                "priority": {"type": "string", "enum": ["none", "low", "medium", "high"]},
                "due_date": {"type": "string", "description": DATE},
                "estimate_minutes": {"type": "integer"},
                "project_id": {"type": "string"},
                "visibility": visibility()
            }),
            required: &["title"],
        },
        Tool {
            name: "update_task",
            description: "Change a task (title, notes, status todo/in_progress/done/cancelled, priority, due_date; null clears due_date). If the task is shared, the change is sent to my partner for approval instead.",
            verb: Patch,
            path: "/api/v1/tasks/{id}",
            write: true,
            props: || j!({
                "id": {"type": "string"},
                "title": {"type": "string"},
                "notes": {"type": "string"},
                "status": {"type": "string", "enum": ["todo", "in_progress", "done", "cancelled"]},
                "priority": {"type": "string", "enum": ["none", "low", "medium", "high"]},
                "due_date": {"type": ["string", "null"], "description": DATE}
            }),
            required: &["id"],
        },
        Tool {
            name: "create_event",
            description: "Add a calendar event. Times are HH:MM in my zone; leave them out for an all-day event.",
            verb: Post,
            path: "/api/v1/events",
            write: true,
            props: || j!({
                "title": {"type": "string"},
                "start_date": {"type": "string", "description": DATE},
                "end_date": {"type": "string", "description": DATE},
                "start_time": {"type": "string", "description": "HH:MM"},
                "end_time": {"type": "string", "description": "HH:MM"},
                "location": {"type": "string"},
                "notes": {"type": "string"},
                "visibility": visibility()
            }),
            required: &["title", "start_date"],
        },
        Tool {
            name: "update_event",
            description: "Change an event. If it is shared, the change is sent to my partner for approval instead.",
            verb: Patch,
            path: "/api/v1/events/{id}",
            write: true,
            props: || j!({
                "id": {"type": "string"},
                "title": {"type": "string"},
                "start_date": {"type": "string", "description": DATE},
                "end_date": {"type": "string", "description": DATE},
                "start_time": {"type": ["string", "null"], "description": "HH:MM"},
                "end_time": {"type": ["string", "null"], "description": "HH:MM"},
                "location": {"type": "string"},
                "notes": {"type": "string"}
            }),
            required: &["id"],
        },
        Tool {
            name: "create_reminder",
            description: "Add a reminder; with a due date and time it sends a notification.",
            verb: Post,
            path: "/api/v1/reminders",
            write: true,
            props: || j!({
                "title": {"type": "string"},
                "notes": {"type": "string"},
                "due_date": {"type": "string", "description": DATE},
                "due_time": {"type": "string", "description": "HH:MM"}
            }),
            required: &["title"],
        },
        Tool {
            name: "complete_reminder",
            description: "Mark a reminder done.",
            verb: Post,
            path: "/api/v1/reminders/{id}/complete",
            write: true,
            props: || j!({"id": {"type": "string"}}),
            required: &["id"],
        },
        Tool {
            name: "capture",
            description: "Drop a thought into my inbox to sort later.",
            verb: Post,
            path: "/api/v1/inbox",
            write: true,
            props: || j!({"text": {"type": "string"}}),
            required: &["text"],
        },
        Tool {
            name: "create_note",
            description: "Write a note (Markdown body).",
            verb: Post,
            path: "/api/v1/notes",
            write: true,
            props: || j!({"title": {"type": "string"}, "body": {"type": "string"}}),
            required: &["title"],
        },
        Tool {
            name: "propose_to_partner",
            description: "Ask my partner to share one of my tasks or events (action share, with item_id), or to add a new shared one (action create, with item). My partner approves or declines it in Directory; nothing is shared until then. Notes are left out unless I say otherwise.",
            verb: Post,
            path: "/api/v1/together/proposals",
            write: true,
            props: || j!({
                "action": {"type": "string", "enum": ["share", "create"]},
                "kind": {"type": "string", "enum": ["task", "event"]},
                "item_id": {"type": "string"},
                "item": {"type": "object", "description": "For create: the same fields as create_task or create_event."},
                "omit": {"type": "array", "items": {"type": "string"}, "description": "Fields to leave out; default [\"notes\"]."}
            }),
            required: &["action", "kind"],
        },
    ]
}

#[derive(Deserialize)]
struct Rpc {
    #[serde(default)]
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

fn reply(id: Value, result: Value) -> Result<Response> {
    json(200, &j!({"jsonrpc": "2.0", "id": id, "result": result}))
}

fn rpc_error(id: Value, code: i32, message: &str) -> Result<Response> {
    json(
        200,
        &j!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
    )
}

fn listed(t: &Tool) -> Value {
    j!({
        "name": t.name,
        "description": t.description,
        "inputSchema": {"type": "object", "properties": (t.props)(), "required": t.required},
        "annotations": {"readOnlyHint": !t.write, "destructiveHint": false},
    })
}

/// `POST /mcp`.
pub async fn handle(mut req: Request, env: Env) -> Result<Response> {
    if req.method() != Method::Post {
        let mut resp = error(405, "method_not_allowed")?;
        resp.headers_mut().set("Allow", "POST")?;
        return Ok(resp);
    }
    let p = try_or_respond!(oauth::assistant(&req, &env).await?);
    let can_write = p.method == AuthMethod::AssistantWrite;
    let bytes = req.bytes().await?;
    if bytes.len() > MAX_BODY {
        return error(413, "too_large");
    }
    let Ok(rpc) = serde_json::from_slice::<Rpc>(&bytes) else {
        return rpc_error(Value::Null, -32700, "parse error");
    };
    let Some(id) = rpc.id else {
        // A notification (e.g. notifications/initialized): nothing to say.
        return Ok(Response::empty()?.with_status(202));
    };
    match rpc.method.as_str() {
        "initialize" => {
            let asked = rpc.params["protocolVersion"].as_str().unwrap_or("");
            let version = PROTOCOLS
                .iter()
                .find(|v| **v == asked)
                .unwrap_or(&PROTOCOLS[0]);
            reply(
                id,
                j!({
                    "protocolVersion": version,
                    "capabilities": {"tools": {"listChanged": false}},
                    "serverInfo": {"name": "Directory", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": "Directory is a private planner shared by two partners. Use these tools to read and change the signed-in partner's tasks, events, reminders, notes, and budget. Dates are YYYY-MM-DD and times HH:MM in their zone. Every item is private (only them), visible (their partner can see it) or together (both own it); respect that and never reveal a partner's private items. You have no access to the partners' chat or comments. Changes to shared items, and anything proposed to the partner, wait for the partner's approval in Directory; say so instead of claiming they are done. You cannot approve on anyone's behalf.",
                }),
            )
        }
        "ping" => reply(id, j!({})),
        "tools/list" => reply(
            id,
            j!({"tools": tools().iter().filter(|t| can_write || !t.write).map(listed).collect::<Vec<_>>()}),
        ),
        "tools/call" => {
            let name = rpc.params["name"].as_str().unwrap_or("");
            let args = match &rpc.params["arguments"] {
                Value::Object(m) => m.clone(),
                Value::Null => Map::new(),
                _ => return rpc_error(id, -32602, "arguments must be an object"),
            };
            let Some(tool) = tools()
                .into_iter()
                .find(|t| t.name == name && (can_write || !t.write))
            else {
                return rpc_error(id, -32602, "unknown tool");
            };
            let result = call(&req, &env, &tool, args).await?;
            reply(id, result)
        }
        _ => rpc_error(id, -32601, "method not found"),
    }
}

fn arg_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// Run one tool as an internal REST request with the caller's own token.
async fn call(
    req: &Request,
    env: &Env,
    tool: &Tool,
    mut args: Map<String, Value>,
) -> Result<Value> {
    let mut url = req.url()?;
    let mut path = tool.path.to_owned();
    if path.contains("{id}") {
        let id = args.remove("id").map(|v| arg_text(&v)).unwrap_or_default();
        if id.is_empty()
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Ok(
                j!({"isError": true, "content": [{"type": "text", "text": "id: expected an id from an earlier result"}]}),
            );
        }
        path = path.replace("{id}", &id);
    }
    url.set_path(&path);
    url.set_query(None);
    let headers = Headers::new();
    if let Some(auth) = req.headers().get("Authorization")? {
        headers.set("Authorization", &auth)?;
    }
    let mut init = RequestInit::new();
    init.with_method(tool.verb.clone());
    if tool.verb == Method::Get {
        let mut q = url.query_pairs_mut();
        for (k, v) in &args {
            q.append_pair(k, &arg_text(v));
        }
    } else {
        if tool.name == "propose_to_partner" && !args.contains_key("omit") {
            args.insert("omit".into(), j!(["notes"]));
        }
        headers.set("Content-Type", "application/json")?;
        init.with_body(Some(Value::Object(args).to_string().into()));
    }
    init.with_headers(headers);
    let inner = Request::new_with_init(url.as_str(), &init)?;
    let mut resp = Box::pin(crate::route(inner, env.clone())).await?;
    let status = resp.status_code();
    let proposal = resp.headers().get("Directory-Proposal")?;
    let mut text = resp.text().await.unwrap_or_default();
    if text.len() > MAX_TEXT {
        let cut = (0..=MAX_TEXT)
            .rev()
            .find(|i| text.is_char_boundary(*i))
            .unwrap_or(0);
        text.truncate(cut);
        text.push_str("\n… (cut short; narrow the request)");
    }
    if let Some(id) = proposal {
        text = format!(
            "Not changed yet: this item is shared, so the change was sent to the partner for approval (proposal {id}).\n{text}"
        );
    }
    Ok(j!({
        "isError": status >= 400,
        "content": [{"type": "text", "text": if status >= 400 { format!("HTTP {status}: {text}") } else { text }}],
    }))
}
