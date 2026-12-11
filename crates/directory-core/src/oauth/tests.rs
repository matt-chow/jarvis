use super::*;
use crate::entropy::testing::CountingEntropy;
use crate::test_util::block_on;
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Default)]
struct Mem {
    clients: RefCell<HashMap<String, Client>>,
    grants: RefCell<HashMap<String, Grant>>,
    codes: RefCell<HashMap<String, Code>>,
    tokens: RefCell<HashMap<String, Token>>,
}

impl OAuthRepository for Mem {
    async fn insert_client(&self, c: &Client) -> Result<(), String> {
        self.clients.borrow_mut().insert(c.id.clone(), c.clone());
        Ok(())
    }
    async fn client(&self, id: &str) -> Result<Option<Client>, String> {
        Ok(self.clients.borrow().get(id).cloned())
    }
    async fn insert_grant(&self, g: &Grant) -> Result<(), String> {
        self.grants.borrow_mut().insert(g.id.clone(), g.clone());
        Ok(())
    }
    async fn grant(&self, id: &str) -> Result<Option<Grant>, String> {
        Ok(self.grants.borrow().get(id).cloned())
    }
    async fn grants(&self, user_id: &str) -> Result<Vec<Grant>, String> {
        Ok(self
            .grants
            .borrow()
            .values()
            .filter(|g| g.user_id == user_id && g.revoked_at.is_none())
            .cloned()
            .collect())
    }
    async fn revoke_grant(&self, user_id: &str, id: &str, now: i64) -> Result<bool, String> {
        let mut grants = self.grants.borrow_mut();
        match grants.get_mut(id) {
            Some(g) if g.user_id == user_id && g.revoked_at.is_none() => {
                g.revoked_at = Some(now);
                self.tokens.borrow_mut().retain(|_, t| t.grant_id != id);
                Ok(true)
            }
            _ => Ok(false),
        }
    }
    async fn touch_grant(&self, id: &str, now: i64) -> Result<(), String> {
        if let Some(g) = self.grants.borrow_mut().get_mut(id) {
            g.last_used_at = Some(now);
        }
        Ok(())
    }
    async fn insert_code(&self, c: &Code) -> Result<(), String> {
        self.codes.borrow_mut().insert(c.hash.clone(), c.clone());
        Ok(())
    }
    async fn take_code(&self, hash: &str) -> Result<Option<Code>, String> {
        Ok(self.codes.borrow_mut().remove(hash))
    }
    async fn insert_token(&self, t: &Token) -> Result<(), String> {
        self.tokens.borrow_mut().insert(t.hash.clone(), t.clone());
        Ok(())
    }
    async fn token(&self, hash: &str) -> Result<Option<Token>, String> {
        Ok(self.tokens.borrow().get(hash).cloned())
    }
    async fn delete_token(&self, hash: &str) -> Result<bool, String> {
        Ok(self.tokens.borrow_mut().remove(hash).is_some())
    }
}

const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
// RFC 7636 appendix B.
const CHALLENGE: &str = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const REDIRECT: &str = "https://claude.ai/api/mcp/auth_callback";

fn session() -> Principal {
    Principal {
        user_id: "u1".into(),
        method: AuthMethod::Session,
    }
}

fn request(client_id: &str, scope: &str) -> AuthorizeRequest {
    AuthorizeRequest {
        client_id: client_id.into(),
        redirect_uri: REDIRECT.into(),
        code_challenge: CHALLENGE.into(),
        code_challenge_method: "S256".into(),
        scope: scope.into(),
    }
}

fn setup(repo: &Mem, e: &CountingEntropy, scope: &str, chosen: &[Scope]) -> (Client, String) {
    let svc = OAuthService::new(repo, e, 1_000);
    let client = block_on(svc.register(Some("Claude"), vec![REDIRECT.into()])).unwrap();
    let (_, code) = block_on(svc.approve(&session(), &request(&client.id, scope), chosen)).unwrap();
    (client, code)
}

#[test]
fn pkce_follows_rfc_7636() {
    assert!(pkce_matches(VERIFIER, CHALLENGE));
    assert!(!pkce_matches("x".repeat(43).as_str(), CHALLENGE));
    assert!(!pkce_matches("short", CHALLENGE));
}

#[test]
fn registration_needs_safe_redirects() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let svc = OAuthService::new(&repo, &e, 1);
    for bad in [
        vec![],
        vec!["http://evil.example/cb".to_string()],
        vec!["https://a/#x".into()],
    ] {
        assert!(matches!(
            block_on(svc.register(None, bad)),
            Err(OAuthError::InvalidRequest(_))
        ));
    }
    let c = block_on(svc.register(None, vec!["http://localhost:6274/cb".into()])).unwrap();
    assert_eq!(c.name, "Assistant");
}

#[test]
fn code_flow_issues_tokens_once_and_checks_everything() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let (client, code) = setup(&repo, &e, "read write", &[Scope::Read, Scope::Write]);
    let svc = OAuthService::new(&repo, &e, 2_000);
    // Wrong verifier burns the code.
    assert_eq!(
        block_on(svc.exchange(&code, &"a".repeat(43), &client.id, REDIRECT)),
        Err(OAuthError::InvalidGrant)
    );
    assert_eq!(
        block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)),
        Err(OAuthError::InvalidGrant)
    );

    let (_, code) =
        block_on(svc.approve(&session(), &request(&client.id, "write"), &[Scope::Write])).unwrap();
    assert_eq!(
        block_on(svc.exchange(&code, VERIFIER, &client.id, "https://other/cb")),
        Err(OAuthError::InvalidGrant)
    );
    let (_, code) =
        block_on(svc.approve(&session(), &request(&client.id, "write"), &[Scope::Write])).unwrap();
    let t = block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)).unwrap();
    assert_eq!(t.scope, "read write");
    let (p, _) = block_on(svc.authenticate(&t.access_token))
        .unwrap()
        .unwrap();
    assert_eq!(p.user_id, "u1");
    assert_eq!(p.method, AuthMethod::AssistantWrite);
    // A refresh token isn't an access token.
    assert_eq!(block_on(svc.authenticate(&t.refresh_token)).unwrap(), None);
}

#[test]
fn partner_can_narrow_scopes_but_not_widen_them() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let (client, code) = setup(&repo, &e, "read write", &[Scope::Read]);
    let svc = OAuthService::new(&repo, &e, 2_000);
    let t = block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)).unwrap();
    assert_eq!(t.scope, "read");
    let (_, code) =
        block_on(svc.approve(&session(), &request(&client.id, "read"), &[Scope::Write])).unwrap();
    let t = block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)).unwrap();
    let (p, _) = block_on(svc.authenticate(&t.access_token))
        .unwrap()
        .unwrap();
    assert_eq!(p.method, AuthMethod::AssistantRead);
    assert_eq!(
        block_on(svc.check(&request(&client.id, "admin"))).err(),
        Some(OAuthError::InvalidScope)
    );
}

#[test]
fn only_a_session_can_consent_or_manage_grants() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let svc = OAuthService::new(&repo, &e, 1);
    let client = block_on(svc.register(None, vec![REDIRECT.into()])).unwrap();
    for method in [AuthMethod::ApiToken, AuthMethod::AssistantWrite] {
        let p = Principal {
            user_id: "u1".into(),
            method,
        };
        assert_eq!(
            block_on(svc.approve(&p, &request(&client.id, ""), &[])).err(),
            Some(OAuthError::SessionRequired)
        );
        assert_eq!(
            block_on(svc.list(&p)).err(),
            Some(OAuthError::SessionRequired)
        );
    }
}

#[test]
fn refresh_rotates_and_revocation_is_immediate() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let (client, code) = setup(&repo, &e, "", &[]);
    let svc = OAuthService::new(&repo, &e, 2_000);
    let t1 = block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)).unwrap();
    assert_eq!(
        block_on(svc.refresh(&t1.refresh_token, "other")),
        Err(OAuthError::InvalidGrant)
    );
    // The failed attempt above already used the refresh token up.
    assert_eq!(
        block_on(svc.refresh(&t1.refresh_token, &client.id)),
        Err(OAuthError::InvalidGrant)
    );

    let (_, code) = block_on(svc.approve(&session(), &request(&client.id, ""), &[])).unwrap();
    let t2 = block_on(svc.exchange(&code, VERIFIER, &client.id, REDIRECT)).unwrap();
    let t3 = block_on(svc.refresh(&t2.refresh_token, &client.id)).unwrap();
    assert_eq!(
        block_on(svc.refresh(&t2.refresh_token, &client.id)),
        Err(OAuthError::InvalidGrant)
    );

    let grants = block_on(svc.list(&session())).unwrap();
    assert_eq!(grants.len(), 2);
    let (_, grant) = block_on(svc.authenticate(&t3.access_token))
        .unwrap()
        .unwrap();
    assert_eq!(grant.last_used_at, Some(2_000));
    let other = Principal {
        user_id: "u2".into(),
        method: AuthMethod::Session,
    };
    assert_eq!(
        block_on(svc.revoke(&other, &grant.id)),
        Err(OAuthError::NotFound)
    );
    block_on(svc.revoke(&session(), &grant.id)).unwrap();
    assert_eq!(block_on(svc.authenticate(&t3.access_token)).unwrap(), None);
    assert_eq!(
        block_on(svc.refresh(&t3.refresh_token, &client.id)),
        Err(OAuthError::InvalidGrant)
    );
    assert_eq!(block_on(svc.list(&session())).unwrap().len(), 1);
}

#[test]
fn tokens_expire() {
    let (repo, e) = (Mem::default(), CountingEntropy::default());
    let (client, code) = setup(&repo, &e, "", &[]);
    let t = block_on(
        OAuthService::new(&repo, &e, 1_000 + CODE_TTL_MS + 1)
            .exchange(&code, VERIFIER, &client.id, REDIRECT),
    );
    assert_eq!(t, Err(OAuthError::InvalidGrant), "codes expire");
    let (_, code) = block_on(OAuthService::new(&repo, &e, 1_000).approve(
        &session(),
        &request(&client.id, ""),
        &[],
    ))
    .unwrap();
    let t = block_on(
        OAuthService::new(&repo, &e, 1_000).exchange(&code, VERIFIER, &client.id, REDIRECT),
    )
    .unwrap();
    let later = OAuthService::new(&repo, &e, 1_000 + ACCESS_TTL_MS);
    assert_eq!(block_on(later.authenticate(&t.access_token)).unwrap(), None);
    assert!(block_on(later.refresh(&t.refresh_token, &client.id)).is_ok());
}

#[test]
fn assistants_reach_only_planner_routes_and_never_approve() {
    use AuthMethod::*;
    let ok = |m, v, p| allows(m, v, p);
    assert!(ok(AssistantRead, "GET", "/api/v1/tasks"));
    assert!(ok(AssistantRead, "GET", "/api/v1/together/slots"));
    assert!(!ok(AssistantRead, "POST", "/api/v1/tasks"));
    assert!(ok(AssistantWrite, "POST", "/api/v1/tasks"));
    assert!(ok(AssistantWrite, "PATCH", "/api/v1/events/e1"));
    assert!(ok(AssistantWrite, "POST", "/api/v1/together/proposals"));
    for (verb, path) in [
        ("DELETE", "/api/v1/tasks/t1"),
        ("POST", "/api/v1/together/proposals/p1/accept"),
        ("POST", "/api/v1/together/proposals/p1/counter"),
        ("GET", "/api/v1/files"),
        ("GET", "/api/v1/export"),
        ("GET", "/api/v1/auth/tokens"),
        ("GET", "/api/v1/preferences"),
        ("PUT", "/api/v1/budget/transactions/x"),
        ("POST", "/api/v1/together/settlements"),
        // No chat or comments for assistants, read or write (D-063, M7).
        ("GET", "/api/v1/messages"),
        ("GET", "/api/v1/messages/unread"),
        ("POST", "/api/v1/messages"),
        ("POST", "/api/v1/together/jar/j1"),
        ("PUT", "/api/v1/together/rhythm"),
    ] {
        assert!(!ok(AssistantWrite, verb, path), "{verb} {path}");
    }
    assert!(ok(Session, "DELETE", "/api/v1/tasks/t1"));
}
