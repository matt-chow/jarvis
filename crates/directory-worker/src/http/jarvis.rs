//! The repositories automation commands execute through (D-024). The JARVIS
//! assistant routes were retired in D-056; Claude and ChatGPT use MCP (D-055).

use crate::bindings;
use crate::d1::{
    D1BlockRepository, D1EventRepository, D1HabitRepository, D1InboxRepository,
    D1JournalRepository, D1LinkRepository, D1NoteRepository, D1PreferencesRepository,
    D1ProjectRepository, D1SearchSource, D1TaskRepository,
};
use directory_core::jarvis::CommandTargets;
use worker::{Env, Result};

/// Repositories commands execute through (one D1 handle each).
pub(crate) struct Targets {
    tasks: D1TaskRepository,
    notes: D1NoteRepository,
    journal: D1JournalRepository,
    inbox: D1InboxRepository,
    search: D1SearchSource,
    projects: D1ProjectRepository,
    events: D1EventRepository,
    habits: D1HabitRepository,
    links: D1LinkRepository,
    blocks: D1BlockRepository,
    preferences: D1PreferencesRepository,
    reminders: crate::d1::D1ReminderRepository,
    categories: crate::d1::D1CategoryRepository,
}

impl Targets {
    pub(crate) fn from_env(env: &Env) -> Result<Self> {
        let db = || env.d1(bindings::DB);
        Ok(Self {
            tasks: D1TaskRepository::new(db()?),
            notes: D1NoteRepository::new(db()?),
            journal: D1JournalRepository::new(db()?),
            inbox: D1InboxRepository::new(db()?),
            search: D1SearchSource::new(db()?),
            projects: D1ProjectRepository::new(db()?),
            events: D1EventRepository::new(db()?),
            habits: D1HabitRepository::new(db()?),
            links: D1LinkRepository::new(db()?),
            blocks: D1BlockRepository::new(db()?),
            preferences: D1PreferencesRepository::new(db()?),
            reminders: crate::d1::D1ReminderRepository::new(db()?),
            categories: crate::d1::D1CategoryRepository::new(db()?),
        })
    }
}

impl CommandTargets for Targets {
    type Tasks = D1TaskRepository;
    type Notes = D1NoteRepository;
    type Journal = D1JournalRepository;
    type Inbox = D1InboxRepository;
    type Search = D1SearchSource;
    type Projects = D1ProjectRepository;
    type Events = D1EventRepository;
    type Habits = D1HabitRepository;
    type Links = D1LinkRepository;
    type Blocks = D1BlockRepository;
    type Preferences = D1PreferencesRepository;
    type Reminders = crate::d1::D1ReminderRepository;
    type Categories = crate::d1::D1CategoryRepository;
    type Zones = crate::zone::IntlZones;
    fn reminders(&self) -> &Self::Reminders {
        &self.reminders
    }
    fn categories(&self) -> &Self::Categories {
        &self.categories
    }
    fn zones(&self) -> &Self::Zones {
        &crate::zone::IntlZones
    }
    fn blocks(&self) -> &D1BlockRepository {
        &self.blocks
    }
    fn preferences(&self) -> &D1PreferencesRepository {
        &self.preferences
    }
    fn links(&self) -> &D1LinkRepository {
        &self.links
    }
    fn events(&self) -> &D1EventRepository {
        &self.events
    }
    fn habits(&self) -> &D1HabitRepository {
        &self.habits
    }
    fn tasks(&self) -> &D1TaskRepository {
        &self.tasks
    }
    fn notes(&self) -> &D1NoteRepository {
        &self.notes
    }
    fn journal(&self) -> &D1JournalRepository {
        &self.journal
    }
    fn inbox(&self) -> &D1InboxRepository {
        &self.inbox
    }
    fn search(&self) -> &D1SearchSource {
        &self.search
    }
    fn projects(&self) -> &D1ProjectRepository {
        &self.projects
    }
}
