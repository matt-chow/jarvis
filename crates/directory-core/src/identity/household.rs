//! Households: the owner and at most one partner (DECISIONS D-051, slice 1b).
//!
//! - The owner invites a partner with a single-use link. Its secret is shown
//!   once; only the SHA-256 hash is stored. One invite is active at a time,
//!   and it expires after [`INVITE_TTL_MS`].
//! - Joining is a passkey registration bound to the invite (a `Join`
//!   challenge). The invite is claimed, the partner created, and the passkey
//!   stored in one transaction, so a link works once and a second partner is
//!   refused.
//! - Removing the partner deletes their passkeys, sessions, and device
//!   tokens. Their user row and data stay, private to them.
//!
//! Sharing between members is a later slice: every data route still scopes by
//! `principal.user_id`.

use super::*;

/// How long an invite link works.
pub const INVITE_TTL_MS: i64 = 7 * DAY_MS;
/// Prefix of invite secrets, so a pasted link is recognisable.
pub const INVITE_PREFIX: &str = "inv_";

/// The household created with the owner. Migration 0030 uses the same rule.
pub fn household_id_for(owner_id: &str) -> String {
    format!("home-{owner_id}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MemberRole {
    Owner,
    Partner,
}

impl MemberRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Partner => "partner",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "owner" => Some(Self::Owner),
            "partner" => Some(Self::Partner),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Membership {
    pub household_id: String,
    pub user_id: String,
    pub role: MemberRole,
    pub joined_at: i64,
}

/// A member as listed to either member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Member {
    pub id: String,
    pub display_name: String,
    pub role: MemberRole,
    pub joined_at: i64,
    /// The caller.
    pub you: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invite {
    pub id: String,
    pub household_id: String,
    pub token_hash: String,
    pub created_by: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub used_at: Option<i64>,
    pub used_by: Option<String>,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InviteStatus {
    Active,
    Used,
    Revoked,
    Expired,
}

impl Invite {
    pub fn status(&self, now: i64) -> InviteStatus {
        if self.used_at.is_some() {
            InviteStatus::Used
        } else if self.revoked_at.is_some() {
            InviteStatus::Revoked
        } else if self.expires_at <= now {
            InviteStatus::Expired
        } else {
            InviteStatus::Active
        }
    }
}

/// An invite as shown to the owner. Never carries the secret or its hash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InviteInfo {
    pub id: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub status: InviteStatus,
}

/// Persistence for households, kept beside [`IdentityRepository`].
pub trait HouseholdRepository {
    async fn membership(&self, user_id: &str) -> Result<Option<Membership>, String>;
    /// Members with their user rows, owner first.
    async fn list_members(&self, household_id: &str) -> Result<Vec<(Membership, User)>, String>;
    /// Revoke the household's other unused invites, then store this one.
    async fn create_invite(&self, invite: &Invite) -> Result<(), String>;
    async fn list_invites(&self, household_id: &str) -> Result<Vec<Invite>, String>;
    async fn find_invite(&self, token_hash: &str) -> Result<Option<Invite>, String>;
    /// Revoke an unused, unrevoked invite; `false` if there was none.
    async fn revoke_invite(&self, household_id: &str, id: &str, at: i64) -> Result<bool, String>;
    /// Atomically claim the invite (unused, unrevoked, unexpired at `now`, and
    /// no partner yet), create the partner, their membership, and passkey.
    /// `false` if the invite could not be claimed (nothing is written).
    async fn join_household(
        &self,
        invite_id: &str,
        user: &User,
        passkey: &Passkey,
        now: i64,
    ) -> Result<bool, String>;
    /// Remove the partner's passkeys, sessions, tokens, and membership.
    /// `false` if `user_id` is not this household's partner.
    async fn remove_partner(&self, household_id: &str, user_id: &str) -> Result<bool, String>;
}

fn info(invite: &Invite, now: i64) -> InviteInfo {
    InviteInfo {
        id: invite.id.clone(),
        created_at: invite.created_at,
        expires_at: invite.expires_at,
        status: invite.status(now),
    }
}

impl<R: IdentityRepository + HouseholdRepository, E: Entropy> IdentityService<'_, R, E> {
    async fn membership_of(&self, principal: &Principal) -> Result<Membership, IdentityError> {
        self.repo
            .membership(&principal.user_id)
            .await
            .map_err(backend)?
            .ok_or(IdentityError::NotFound)
    }

    async fn owner_membership(&self, principal: &Principal) -> Result<Membership, IdentityError> {
        let m = self.membership_of(principal).await?;
        if m.role != MemberRole::Owner {
            return Err(IdentityError::OwnerOnly);
        }
        Ok(m)
    }

    async fn has_partner(&self, household_id: &str) -> Result<bool, IdentityError> {
        Ok(self
            .repo
            .list_members(household_id)
            .await
            .map_err(backend)?
            .iter()
            .any(|(m, _)| m.role == MemberRole::Partner))
    }

    /// Owner only. Replaces any unused invite. The secret is returned once.
    pub async fn create_invite(
        &self,
        principal: &Principal,
    ) -> Result<(InviteInfo, String), IdentityError> {
        let m = self.owner_membership(principal).await?;
        if self.has_partner(&m.household_id).await? {
            return Err(IdentityError::PartnerExists);
        }
        let secret = format!("{INVITE_PREFIX}{}", b64url_encode(&self.random(32)));
        let invite = Invite {
            id: self.random_id(),
            household_id: m.household_id,
            token_hash: sha256_hex(secret.as_bytes()),
            created_by: principal.user_id.clone(),
            created_at: self.now,
            expires_at: self.now + INVITE_TTL_MS,
            used_at: None,
            used_by: None,
            revoked_at: None,
        };
        self.repo.create_invite(&invite).await.map_err(backend)?;
        Ok((info(&invite, self.now), secret))
    }

    /// Owner only: the household's invites, newest first.
    pub async fn list_invites(
        &self,
        principal: &Principal,
    ) -> Result<Vec<InviteInfo>, IdentityError> {
        let m = self.owner_membership(principal).await?;
        let mut list: Vec<InviteInfo> = self
            .repo
            .list_invites(&m.household_id)
            .await
            .map_err(backend)?
            .iter()
            .map(|i| info(i, self.now))
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        Ok(list)
    }

    pub async fn revoke_invite(
        &self,
        principal: &Principal,
        id: &str,
    ) -> Result<(), IdentityError> {
        let m = self.owner_membership(principal).await?;
        if self
            .repo
            .revoke_invite(&m.household_id, id, self.now)
            .await
            .map_err(backend)?
        {
            Ok(())
        } else {
            Err(IdentityError::NotFound)
        }
    }

    /// Both members see who is in the household.
    pub async fn list_members(&self, principal: &Principal) -> Result<Vec<Member>, IdentityError> {
        let m = self.membership_of(principal).await?;
        let mut list: Vec<Member> = self
            .repo
            .list_members(&m.household_id)
            .await
            .map_err(backend)?
            .into_iter()
            .map(|(m, u)| Member {
                you: u.id == principal.user_id,
                id: u.id,
                display_name: u.display_name,
                role: m.role,
                joined_at: m.joined_at,
            })
            .collect();
        list.sort_by_key(|m| (m.role != MemberRole::Owner, m.joined_at));
        Ok(list)
    }

    /// Owner only: remove the partner. Their data is kept, private to them.
    pub async fn remove_member(
        &self,
        principal: &Principal,
        user_id: &str,
    ) -> Result<(), IdentityError> {
        let m = self.owner_membership(principal).await?;
        if user_id == principal.user_id {
            return Err(IdentityError::InvalidInput("member"));
        }
        if self
            .repo
            .remove_partner(&m.household_id, user_id)
            .await
            .map_err(backend)?
        {
            Ok(())
        } else {
            Err(IdentityError::NotFound)
        }
    }

    /// Unauthenticated: check the invite and start the partner's passkey
    /// registration. Every unusable invite gives the same error.
    pub async fn begin_join(
        &self,
        secret: &str,
        display_name: Option<&str>,
    ) -> Result<CreationOptions, IdentityError> {
        let rp = self.config.require_rp()?;
        let secret = secret.trim();
        if !secret.starts_with(INVITE_PREFIX) {
            return Err(IdentityError::InviteInvalid);
        }
        let invite = self
            .repo
            .find_invite(&sha256_hex(secret.as_bytes()))
            .await
            .map_err(backend)?
            .filter(|i| i.status(self.now) == InviteStatus::Active)
            .ok_or(IdentityError::InviteInvalid)?;
        if self.has_partner(&invite.household_id).await? {
            return Err(IdentityError::PartnerExists);
        }
        let display_name = clean_name(display_name, "Partner")?;
        let user_id = self.random_id();
        let challenge = self
            .new_challenge(ChallengePurpose::Join {
                user_id: user_id.clone(),
                display_name: display_name.clone(),
                invite_id: invite.id,
            })
            .await?;
        Ok(self.creation_options(rp, &challenge, &user_id, &display_name, &[]))
    }

    /// Finish joining: verify the passkey, then claim the invite atomically.
    pub async fn finish_join(
        &self,
        input: &RegistrationInput,
    ) -> Result<IssuedSession, IdentityError> {
        let rp = self.config.require_rp()?;
        let reg = input.decode()?;
        let challenge = self.consume_challenge(&input.challenge_id).await?;
        let ChallengePurpose::Join {
            user_id,
            display_name,
            invite_id,
        } = challenge.purpose
        else {
            return Err(IdentityError::ChallengeInvalid);
        };
        let sign_count = webauthn::verify_registration(&reg, &challenge.challenge, rp)?;
        let user = User {
            id: user_id,
            display_name,
            created_at: self.now,
        };
        let name = clean_name(input.name.as_deref(), "Passkey")?;
        let passkey = self.new_passkey(&reg, &user.id, name, sign_count);
        if !self
            .repo
            .join_household(&invite_id, &user, &passkey, self.now)
            .await
            .map_err(backend)?
        {
            return Err(IdentityError::InviteInvalid);
        }
        self.issue_session(user, input.remember).await
    }
}
