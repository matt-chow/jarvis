use super::*;
use crate::identity::AuthMethod;
use crate::test_util::block_on;
use std::cell::RefCell;

#[derive(Default)]
struct Repo {
    session: RefCell<Option<Session>>,
    /// Simulates a partner's write landing between our read and write.
    race: bool,
    solo: bool,
}

impl ListenRepository for Repo {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        let partner = match user_id {
            "ann" if !self.solo => Some("bo".to_owned()),
            "bo" => Some("ann".to_owned()),
            _ => None,
        };
        Ok(Some(Household {
            id: "home".into(),
            me: user_id.into(),
            partner,
        }))
    }
    async fn session(&self, _h: &str) -> Result<Option<Session>, String> {
        Ok(self.session.borrow().clone())
    }
    async fn put(&self, _h: &str, s: &Session, expected: i64) -> Result<bool, String> {
        let stored = self.session.borrow().as_ref().map_or(0, |s| s.version);
        if self.race || stored != expected {
            return Ok(false);
        }
        *self.session.borrow_mut() = Some(s.clone());
        Ok(true)
    }
    async fn shared_files(&self, _h: &str) -> Result<Vec<FileEntry>, String> {
        let file = |id: &str, content_type: &str| FileEntry {
            id: id.into(),
            owner_id: "ann".into(),
            folder: String::new(),
            name: format!("{id}.bin"),
            size: 1,
            content_type: content_type.into(),
            created_at: 0,
            updated_at: 0,
        };
        Ok(vec![
            file("song1", "audio/mpeg"),
            file("song2", "audio/ogg"),
            file("photo", "image/png"),
        ])
    }
}

fn who(id: &str) -> Principal {
    Principal {
        user_id: id.into(),
        method: AuthMethod::Session,
    }
}

fn q(ids: &[&str]) -> Option<Vec<String>> {
    Some(ids.iter().map(|s| s.to_string()).collect())
}

#[test]
fn partners_share_one_clock_and_stale_changes_are_refused() {
    let repo = Repo::default();
    let at = |now| ListenService::new(&repo, now);
    assert_eq!(block_on(at(0).get(&who("ann"))).unwrap().version, 0);

    let s = block_on(at(1_000).change(
        &who("ann"),
        Change {
            version: 0,
            queue: q(&["song1", "song2"]),
            playing: Some(true),
            ..Change::default()
        },
    ))
    .unwrap();
    assert_eq!((s.version, s.track, s.position_ms, s.at), (1, 0, 0, 1_000));
    // Bo sees the clock moving: 4 s later, 4 s in.
    let seen = block_on(at(5_000).get(&who("bo"))).unwrap();
    assert_eq!(seen.position_at(5_000), 4_000);

    // Bo pauses; the server keeps where it was.
    let s = block_on(at(5_000).change(
        &who("bo"),
        Change {
            version: 1,
            playing: Some(false),
            ..Change::default()
        },
    ))
    .unwrap();
    assert_eq!(
        (s.playing, s.position_ms, s.position_at(60_000)),
        (false, 4_000, 4_000)
    );
    assert_eq!(s.updated_by.as_deref(), Some("bo"));

    // Ann's skip was based on version 1: refused, with the current state.
    let err = block_on(at(5_100).change(
        &who("ann"),
        Change {
            version: 1,
            track: Some(1),
            ..Change::default()
        },
    ))
    .unwrap_err();
    assert!(matches!(err, ListenError::Conflict(ref s) if s.version == 2 && !s.playing));

    // Retried on version 2, a new track starts from zero.
    let s = block_on(at(5_200).change(
        &who("ann"),
        Change {
            version: 2,
            track: Some(1),
            playing: Some(true),
            ..Change::default()
        },
    ))
    .unwrap();
    assert_eq!((s.track, s.position_ms, s.version), (1, 0, 3));

    // Removing the earlier song shifts the index but keeps song2 playing on.
    let s = block_on(at(7_200).change(
        &who("bo"),
        Change {
            version: 3,
            queue: q(&["song2"]),
            track: Some(0),
            ..Change::default()
        },
    ))
    .unwrap();
    assert_eq!((s.track, s.position_ms), (0, 2_000));
}

#[test]
fn the_queue_takes_only_shared_audio_and_needs_a_partner() {
    let repo = Repo::default();
    let svc = ListenService::new(&repo, 0);
    let bad = Change {
        version: 0,
        queue: q(&["song1", "photo"]),
        ..Change::default()
    };
    assert!(matches!(
        block_on(svc.change(&who("ann"), bad)),
        Err(ListenError::Invalid("queue", _))
    ));
    let past = Change {
        version: 0,
        queue: q(&["song1"]),
        track: Some(1),
        ..Change::default()
    };
    assert!(matches!(
        block_on(svc.change(&who("ann"), past)),
        Err(ListenError::Invalid("track", _))
    ));
    // An empty queue stops playback.
    let s = block_on(svc.change(
        &who("ann"),
        Change {
            version: 0,
            queue: q(&[]),
            playing: Some(true),
            ..Change::default()
        },
    ))
    .unwrap();
    assert!(!s.playing);

    assert_eq!(
        block_on(svc.file(&who("bo"), "song2")).unwrap().owner_id,
        "ann"
    );
    assert_eq!(
        block_on(svc.file(&who("bo"), "photo")),
        Err(ListenError::NotFound)
    );

    let solo = Repo {
        solo: true,
        ..Repo::default()
    };
    assert_eq!(
        block_on(ListenService::new(&solo, 0).get(&who("ann"))),
        Err(ListenError::NoPartner)
    );
}

#[test]
fn losing_a_write_race_reports_a_conflict() {
    let repo = Repo {
        race: true,
        ..Repo::default()
    };
    let r = block_on(ListenService::new(&repo, 0).change(
        &who("ann"),
        Change {
            version: 0,
            playing: Some(true),
            ..Change::default()
        },
    ));
    assert!(matches!(r, Err(ListenError::Conflict(_))));
}
