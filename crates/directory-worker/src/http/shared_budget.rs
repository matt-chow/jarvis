//! Budget items as the Together service sees them (D-053). What a partner
//! may see is a projection: account ids, balances, and other transactions
//! never leave the owner's ledger.

use crate::d1::D1BudgetRepository;
use crate::entropy::WebCryptoEntropy;
use directory_core::budget::{
    BudgetError, BudgetRepository, BudgetService, Entity, GoalInput, Item, TransactionInput,
};
use directory_core::identity::Principal;
use directory_core::together::{Action, ItemError, Kind};
use directory_core::validate;
use serde_json::{json, Map, Value};
use worker::D1Database;

fn entity(kind: Kind) -> Result<Entity, ItemError> {
    match kind {
        Kind::BudgetCategory => Ok(Entity::Category),
        Kind::BudgetTransaction => Ok(Entity::Transaction),
        Kind::BudgetGoal => Ok(Entity::Goal),
        _ => Err(ItemError::Invalid("not a budget item".into())),
    }
}

fn budget_err(e: BudgetError) -> ItemError {
    match e {
        BudgetError::Invalid(f, w) => ItemError::Invalid(format!("{f}: {w}")),
        BudgetError::Exists => ItemError::Exists,
        BudgetError::NotFound => ItemError::NotFound,
        BudgetError::Backend(d) => ItemError::Backend(d),
    }
}

fn to_value<T: serde::Serialize>(v: &T) -> Result<Value, ItemError> {
    serde_json::to_value(v).map_err(|e| ItemError::Backend(e.to_string()))
}

fn shape<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T, ItemError> {
    serde_json::from_value(v.clone()).map_err(|e| ItemError::Invalid(e.to_string()))
}

pub struct SharedBudget {
    repo: D1BudgetRepository,
    now: i64,
}

impl SharedBudget {
    pub fn new(db: D1Database, now: i64) -> Self {
        Self {
            repo: D1BudgetRepository::new(db),
            now,
        }
    }

    fn service(&self) -> BudgetService<'_, D1BudgetRepository, WebCryptoEntropy> {
        BudgetService::new(&self.repo, &WebCryptoEntropy, self.now)
    }

    async fn get(&self, owner: &Principal, e: Entity, id: &str) -> Result<Option<Item>, ItemError> {
        self.repo
            .get(&owner.user_id, e, id)
            .await
            .map_err(ItemError::Backend)
    }

    /// `(version, projection)` of the owner's item.
    pub async fn load(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
    ) -> Result<Option<(i64, Value)>, ItemError> {
        Ok(match self.get(owner, entity(kind)?, id).await? {
            Some(Item::Transaction(t)) => {
                let category = match &t.category_id {
                    Some(c) => match self.get(owner, Entity::Category, c).await? {
                        Some(Item::Category(c)) => Value::String(c.name),
                        _ => Value::Null,
                    },
                    None => Value::Null,
                };
                Some((
                    t.updated_at,
                    json!({
                        "id": t.id, "kind": t.kind, "amount": t.amount, "date": t.date,
                        "payee": t.payee, "note": t.note, "split": t.split, "plan": t.plan,
                        "category": category,
                    }),
                ))
            }
            Some(Item::Category(c)) => {
                // This month's spending; the transactions themselves only
                // when the owner shared full detail (summary omits them).
                let month = &validate::civil_from_days(self.now.div_euclid(86_400_000))[..7];
                let all = self
                    .repo
                    .load(&owner.user_id, true)
                    .await
                    .map_err(ItemError::Backend)?;
                let mine: Vec<_> = all
                    .transactions
                    .iter()
                    .filter(|t| {
                        t.category_id.as_deref() == Some(&c.id) && t.date.starts_with(month)
                    })
                    .collect();
                Some((
                    c.updated_at,
                    json!({
                        "id": c.id, "name": c.name, "kind": c.kind, "color": c.color,
                        "monthly_budget": c.monthly_budget, "month": month,
                        "spent": mine.iter().map(|t| t.amount).sum::<i64>(),
                        "transactions": mine.iter().map(|t| json!({
                            "date": t.date, "amount": t.amount, "payee": t.payee,
                        })).collect::<Vec<_>>(),
                    }),
                ))
            }
            Some(Item::Goal(g)) => Some((g.updated_at, to_value(&g)?)),
            _ => None,
        })
    }

    pub fn check(kind: Kind, action: Action, item: &Value) -> Result<(), ItemError> {
        match (kind, action) {
            (Kind::BudgetTransaction, Action::Create) => {
                shape::<TransactionInput>(item).map(|_| ())
            }
            (Kind::BudgetGoal, Action::Create) => shape::<GoalInput>(item).map(|_| ()),
            (_, Action::Create) => Err(ItemError::Invalid("can't be proposed new".into())),
            _ if item.is_object() => entity(kind).map(|_| ()),
            _ => Err(ItemError::Invalid("expected an object of changes".into())),
        }
    }

    pub async fn create(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        input: &Value,
    ) -> Result<(), ItemError> {
        let s = self.service();
        match kind {
            Kind::BudgetTransaction => {
                let mut t: TransactionInput = shape(input)?;
                t.id = Some(id.to_owned());
                s.create_transaction(owner, t).await.map(|_| ())
            }
            Kind::BudgetGoal => {
                let mut g: GoalInput = shape(input)?;
                g.id = Some(id.to_owned());
                s.create_goal(owner, g).await.map(|_| ())
            }
            _ => return Err(ItemError::Invalid("can't be proposed new".into())),
        }
        .map_err(budget_err)
    }

    /// Apply a partial change: the current record with the changed fields
    /// laid over it, then the module's own validation.
    pub async fn update(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        patch: &Value,
    ) -> Result<(), ItemError> {
        let current = match self.get(owner, entity(kind)?, id).await? {
            Some(Item::Transaction(t)) => to_value(&t)?,
            Some(Item::Category(c)) => to_value(&c)?,
            Some(Item::Goal(g)) => to_value(&g)?,
            _ => return Err(ItemError::NotFound),
        };
        let mut merged: Map<String, Value> = current.as_object().cloned().unwrap_or_default();
        if let Some(changes) = patch.as_object() {
            for (k, v) in changes {
                merged.insert(k.clone(), v.clone());
            }
        }
        let merged = Value::Object(merged);
        let s = self.service();
        match kind {
            Kind::BudgetTransaction => s
                .replace_transaction(owner, id, shape(&merged)?)
                .await
                .map(|_| ()),
            Kind::BudgetCategory => s
                .replace_category(owner, id, shape(&merged)?)
                .await
                .map(|_| ()),
            _ => s.replace_goal(owner, id, shape(&merged)?).await.map(|_| ()),
        }
        .map_err(budget_err)
    }

    pub async fn delete(&self, owner: &Principal, kind: Kind, id: &str) -> Result<(), ItemError> {
        self.service()
            .delete(owner, entity(kind)?, id)
            .await
            .map_err(budget_err)
    }
}
