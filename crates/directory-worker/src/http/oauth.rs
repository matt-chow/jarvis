//! OAuth 2.1 endpoints for the remote MCP connector (D-055): discovery
//! metadata, dynamic client registration, the authorize redirect to the
//! app's consent screen, consent itself (passkey session only), the token
//! and revocation endpoints, and "Connected assistants" in Settings.

use super::auth::{throttle, Identity};
use super::{error, error_with, json, no_content, read_json};
use crate::d1::D1OAuthRepository;
use crate::{bindings, entropy::WebCryptoEntropy, try_or_respond};
use directory_core::oauth::{AuthorizeRequest, OAuthError, OAuthService, Scope};
use serde::{Deserialize, Serialize};
use serde_json::json as j;
use worker::{Date, Env, Request, Response, Result, RouteContext, Url};

pub struct OAuth {
    repo: D1OAuthRepository,
    now: i64,
}

impl OAuth {
    pub fn from_env(env: &Env) -> Result<Self> {
        Ok(Self {
            repo: D1OAuthRepository::new(env.d1(bindings::DB)?),
            now: Date::now().as_millis() as i64,
        })
    }

    pub fn service(&self) -> OAuthService<'_, D1OAuthRepository, WebCryptoEntropy> {
        OAuthService::new(&self.repo, &WebCryptoEntropy, self.now)
    }
}

pub fn origin(req: &Request) -> Result<String> {
    Ok(req.url()?.origin().ascii_serialization())
}

/// Where an MCP client learns how to get a token (RFC 9728).
pub fn resource_metadata_url(req: &Request) -> Result<String> {
    Ok(format!(
        "{}/.well-known/oauth-protected-resource",
        origin(req)?
    ))
}

pub(crate) fn oauth_error(e: OAuthError) -> Result<Response> {
    let status = match e {
        OAuthError::InvalidClient => 401,
        OAuthError::SessionRequired => 403,
        OAuthError::NotFound => 404,
        OAuthError::Backend(ref detail) => {
            worker::console_error!("oauth backend error: {detail}");
            502
        }
        _ => 400,
    };
    match e {
        OAuthError::InvalidRequest(why) => error_with(status, e.code(), why),
        _ => error(status, e.code()),
    }
}

pub async fn protected_resource(req: Request, _rc: RouteContext<()>) -> Result<Response> {
    let o = origin(&req)?;
    json(
        200,
        &j!({
            "resource": format!("{o}/mcp"),
            "authorization_servers": [o],
            "scopes_supported": ["read", "write"],
            "bearer_methods_supported": ["header"],
            "resource_name": "Directory",
        }),
    )
}

pub async fn server_metadata(req: Request, _rc: RouteContext<()>) -> Result<Response> {
    let o = origin(&req)?;
    json(
        200,
        &j!({
            "issuer": o,
            "authorization_endpoint": format!("{o}/oauth/authorize"),
            "token_endpoint": format!("{o}/oauth/token"),
            "registration_endpoint": format!("{o}/oauth/register"),
            "revocation_endpoint": format!("{o}/oauth/revoke"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
            "scopes_supported": ["read", "write"],
        }),
    )
}

#[derive(Deserialize)]
struct Registration {
    #[serde(default)]
    client_name: Option<String>,
    #[serde(default)]
    redirect_uris: Vec<String>,
}

/// RFC 7591. Open by design (Claude and ChatGPT register themselves), so it
/// is throttled per IP and only ever yields a public client that still needs
/// a partner's passkey consent.
pub async fn register(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    if let Some(resp) = throttle(&req, &rc).await? {
        return Ok(resp);
    }
    let input: Registration = try_or_respond!(read_json(&mut req).await?);
    let o = OAuth::from_env(&rc.env)?;
    match o
        .service()
        .register(input.client_name.as_deref(), input.redirect_uris)
        .await
    {
        Ok(c) => json(
            201,
            &j!({
                "client_id": c.id,
                "client_name": c.name,
                "redirect_uris": c.redirect_uris,
                "client_id_issued_at": c.created_at / 1000,
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none",
            }),
        ),
        Err(OAuthError::InvalidRequest(why)) => error_with(400, "invalid_redirect_uri", why),
        Err(e) => oauth_error(e),
    }
}

fn query(url: &Url, name: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default()
}

fn authorize_request(url: &Url) -> AuthorizeRequest {
    AuthorizeRequest {
        client_id: query(url, "client_id"),
        redirect_uri: query(url, "redirect_uri"),
        code_challenge: query(url, "code_challenge"),
        code_challenge_method: query(url, "code_challenge_method"),
        scope: query(url, "scope"),
    }
}

/// `redirect_uri` with `params` appended (the URI may already have a query).
fn redirect_with(uri: &str, params: &[(&str, &str)]) -> Result<String> {
    let mut url = Url::parse(uri)?;
    {
        let mut q = url.query_pairs_mut();
        for (k, v) in params.iter().filter(|(_, v)| !v.is_empty()) {
            q.append_pair(k, v);
        }
    }
    Ok(url.to_string())
}

/// Browser entry point. A bad client or redirect URI is answered here and
/// never redirected (it could be an open redirect); anything else goes to
/// the app's consent screen, which needs the partner's passkey session.
pub async fn authorize(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let url = req.url()?;
    let ar = authorize_request(&url);
    let o = OAuth::from_env(&rc.env)?;
    match o.service().check(&ar).await {
        Ok(_) if query(&url, "response_type") == "code" => {
            let to = format!(
                "{}/#/authorize?{}",
                origin(&req)?,
                url.query().unwrap_or("")
            );
            Response::redirect(Url::parse(&to)?)
        }
        Err(OAuthError::InvalidClient)
        | Err(OAuthError::InvalidRequest("redirect_uri is not registered")) => Response::error(
            "Unknown assistant or redirect address. Connect again from the assistant.",
            400,
        ),
        Err(OAuthError::Backend(e)) => {
            worker::console_error!("oauth backend error: {e}");
            Response::error("Directory is unavailable. Try again.", 502)
        }
        result => {
            let code = match result {
                Err(e) => e.code(),
                Ok(_) => "unsupported_response_type",
            };
            let to = redirect_with(
                &ar.redirect_uri,
                &[("error", code), ("state", &query(&url, "state"))],
            )?;
            Response::redirect(Url::parse(&to)?)
        }
    }
}

#[derive(Serialize)]
struct Consent {
    client_name: String,
    scopes: Vec<Scope>,
    redirect_uri: String,
}

/// `GET /api/v1/oauth/authorize?…` — what the consent screen shows.
pub async fn consent(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let p = try_or_respond!(super::auth::principal(&req, &rc.env).await?);
    if p.method != directory_core::identity::AuthMethod::Session {
        return error(403, "session_required");
    }
    let o = OAuth::from_env(&rc.env)?;
    let ar = authorize_request(&req.url()?);
    match o.service().check(&ar).await {
        // check() proved redirect_uri is registered: Deny may send the partner back there.
        Ok((client, scopes)) => json(
            200,
            &Consent {
                client_name: client.name,
                scopes,
                redirect_uri: ar.redirect_uri,
            },
        ),
        Err(e) => oauth_error(e),
    }
}

#[derive(Deserialize)]
struct Approve {
    client_id: String,
    redirect_uri: String,
    code_challenge: String,
    #[serde(default)]
    code_challenge_method: String,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    state: String,
    /// What the partner ticked; may narrow `scope`, never widen it.
    scopes: Vec<Scope>,
}

/// `POST /api/v1/oauth/approve` — the partner said yes. Session only (the
/// core refuses anything else); cookie writes need an allowed Origin.
pub async fn approve(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let p = try_or_respond!(super::auth::principal(&req, &rc.env).await?);
    let input: Approve = try_or_respond!(read_json(&mut req).await?);
    let ar = AuthorizeRequest {
        client_id: input.client_id,
        redirect_uri: input.redirect_uri,
        code_challenge: input.code_challenge,
        code_challenge_method: input.code_challenge_method,
        scope: input.scope,
    };
    let o = OAuth::from_env(&rc.env)?;
    match o.service().approve(&p, &ar, &input.scopes).await {
        Ok((_, code)) => json(
            200,
            &j!({ "redirect": redirect_with(&ar.redirect_uri, &[("code", &code), ("state", &input.state)])? }),
        ),
        Err(e) => oauth_error(e),
    }
}

/// Token and revocation requests are form-encoded (RFC 6749 §4.1.3).
async fn form(req: &mut Request) -> Result<Vec<(String, String)>> {
    let body = req.text().await?;
    if body.len() > 8 * 1024 {
        return Ok(Vec::new());
    }
    let mut url = Url::parse("http://form.invalid/")?;
    url.set_query(Some(&body));
    Ok(url.query_pairs().into_owned().collect())
}

fn field<'a>(f: &'a [(String, String)], name: &str) -> &'a str {
    f.iter()
        .find(|(k, _)| k == name)
        .map_or("", |(_, v)| v.as_str())
}

pub async fn token(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    if let Some(resp) = throttle(&req, &rc).await? {
        return Ok(resp);
    }
    let f = form(&mut req).await?;
    let o = OAuth::from_env(&rc.env)?;
    let svc = o.service();
    let result = match field(&f, "grant_type") {
        "authorization_code" => {
            svc.exchange(
                field(&f, "code"),
                field(&f, "code_verifier"),
                field(&f, "client_id"),
                field(&f, "redirect_uri"),
            )
            .await
        }
        "refresh_token" => {
            svc.refresh(field(&f, "refresh_token"), field(&f, "client_id"))
                .await
        }
        _ => return error(400, "unsupported_grant_type"),
    };
    match result {
        Ok(tokens) => json(200, &tokens),
        Err(e) => oauth_error(e),
    }
}

pub async fn revoke(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let f = form(&mut req).await?;
    let o = OAuth::from_env(&rc.env)?;
    match o.service().revoke_token(field(&f, "token")).await {
        Ok(()) => json(200, &j!({})),
        Err(e) => oauth_error(e),
    }
}

/// `GET /api/v1/oauth/grants` — Settings › Connected assistants.
pub async fn grants(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let p = try_or_respond!(super::auth::principal(&req, &rc.env).await?);
    let o = OAuth::from_env(&rc.env)?;
    match o.service().list(&p).await {
        Ok(list) => json(200, &list),
        Err(e) => oauth_error(e),
    }
}

/// `DELETE /api/v1/oauth/grants/:id` — disconnect an assistant.
pub async fn revoke_grant(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let p = try_or_respond!(super::auth::principal(&req, &rc.env).await?);
    let id = rc.param("id").cloned().unwrap_or_default();
    let o = OAuth::from_env(&rc.env)?;
    match o.service().revoke(&p, &id).await {
        Ok(()) => no_content(),
        Err(e) => oauth_error(e),
    }
}

/// Resolve an MCP access token. `Err` is a ready 401 pointing at the
/// resource metadata, which is how an MCP client discovers OAuth.
pub async fn assistant(
    req: &Request,
    env: &Env,
) -> Result<std::result::Result<directory_core::identity::Principal, Response>> {
    let token =
        directory_core::identity::bearer_token(req.headers().get("Authorization")?.as_deref())
            .map(str::to_owned);
    let o = OAuth::from_env(env)?;
    if let Some(t) = token {
        match o.service().authenticate(&t).await {
            Ok(Some((p, _))) => return Ok(Ok(p)),
            Ok(None) => {}
            Err(e) => return Ok(Err(oauth_error(e)?)),
        }
    }
    let mut resp = error(401, "unauthorized")?;
    resp.headers_mut().set(
        "WWW-Authenticate",
        &format!(
            "Bearer resource_metadata=\"{}\"",
            resource_metadata_url(req)?
        ),
    )?;
    Ok(Err(resp))
}

/// Identity has no OAuth state; `auth::authenticate` calls this for `dmcp_`
/// bearer tokens.
pub async fn principal_for(
    identity: &Identity,
    token: &str,
) -> std::result::Result<Option<directory_core::identity::Principal>, OAuthError> {
    Ok(identity
        .oauth()
        .service()
        .authenticate(token)
        .await?
        .map(|(p, _)| p))
}
