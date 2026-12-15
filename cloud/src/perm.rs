//! Who may do what in a squad, as pure functions. The owner is the host; everyone else is a guest.

pub const MAX_SQUADS_PER_USER: usize = 10;
pub const MAX_SQUAD_MEMBERS: usize = 40;
pub const MAX_FRIENDS: usize = 40;
pub const SQUAD_CHAT_HISTORY: usize = 200;
pub const INVITE_TTL_MS: u64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Host,
    Guest,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Host => "host",
            Role::Guest => "guest",
        }
    }
    pub fn parse(s: &str) -> Role {
        if s == "host" { Role::Host } else { Role::Guest }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Denied {
    NotMember,
    Locked,
    Forbidden,
    SelfAction,
    Full,
}

impl Denied {
    pub fn code(&self) -> &'static str {
        match self {
            Denied::NotMember => "not_member",
            Denied::Locked => "squad_locked",
            Denied::Forbidden => "forbidden",
            Denied::SelfAction => "bad_request",
            Denied::Full => "squad_full",
        }
    }
}

/// Joining the squad (becoming a member). A locked squad is invite-only.
pub fn can_join(locked: bool, is_member: bool, has_invite: bool, member_count: usize) -> Result<(), Denied> {
    if is_member {
        return Ok(());
    }
    if locked && !has_invite {
        return Err(Denied::Locked);
    }
    if member_count >= MAX_SQUAD_MEMBERS {
        return Err(Denied::Full);
    }
    Ok(())
}

/// Entering the voice room of a squad: members only (this is checked on every socket join).
pub fn can_enter(role: Option<Role>) -> Result<Role, Denied> {
    role.ok_or(Denied::NotMember)
}

/// The host may remove a guest. Nobody removes the host or themselves (leaving is separate).
pub fn can_kick(actor: Role, actor_id: &str, target: Option<Role>, target_id: &str) -> Result<(), Denied> {
    if actor != Role::Host {
        return Err(Denied::Forbidden);
    }
    if actor_id == target_id {
        return Err(Denied::SelfAction);
    }
    match target {
        None => Err(Denied::NotMember),
        Some(Role::Host) => Err(Denied::Forbidden),
        Some(Role::Guest) => Ok(()),
    }
}

pub fn can_lock(actor: Role) -> Result<(), Denied> {
    if actor == Role::Host { Ok(()) } else { Err(Denied::Forbidden) }
}

/// Only the host passes host, and only to another member.
pub fn can_transfer(actor: Role, actor_id: &str, target: Option<Role>, target_id: &str) -> Result<(), Denied> {
    if actor != Role::Host {
        return Err(Denied::Forbidden);
    }
    if actor_id == target_id {
        return Err(Denied::SelfAction);
    }
    target.map(|_| ()).ok_or(Denied::NotMember)
}

/// A host may leave only if somebody else can take over, or the squad is empty (it is then deleted).
pub fn can_leave(role: Role, member_count: usize) -> Result<(), Denied> {
    if role == Role::Host && member_count > 1 { Err(Denied::Forbidden) } else { Ok(()) }
}

/// Friends: you cannot friend yourself, and you need to have met in a squad (or hold an invite).
pub fn can_friend(me: &str, other: &str, share_squad: bool, has_invite: bool) -> Result<(), Denied> {
    if me == other {
        return Err(Denied::SelfAction);
    }
    if share_squad || has_invite { Ok(()) } else { Err(Denied::Forbidden) }
}

/// A personal device may sign any of its user's devices out; a club PC only itself.
pub fn can_revoke_device(actor_is_personal: bool, target_is_self: bool, owns_target: bool) -> bool {
    owns_target && (actor_is_personal || target_is_self)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joining_rules() {
        assert_eq!(can_join(false, false, false, 3), Ok(()));
        assert_eq!(can_join(true, false, false, 3), Err(Denied::Locked));
        assert_eq!(can_join(true, false, true, 3), Ok(()));
        assert_eq!(can_join(true, true, false, 3), Ok(())); // members always get back in
        assert_eq!(can_join(false, false, false, MAX_SQUAD_MEMBERS), Err(Denied::Full));
        assert_eq!(can_join(false, true, false, MAX_SQUAD_MEMBERS), Ok(()));
    }

    #[test]
    fn entering_needs_membership() {
        assert_eq!(can_enter(None), Err(Denied::NotMember));
        assert_eq!(can_enter(Some(Role::Guest)), Ok(Role::Guest));
    }

    #[test]
    fn kick_rules() {
        assert_eq!(can_kick(Role::Host, "a", Some(Role::Guest), "b"), Ok(()));
        assert_eq!(can_kick(Role::Guest, "b", Some(Role::Guest), "c"), Err(Denied::Forbidden));
        assert_eq!(can_kick(Role::Host, "a", Some(Role::Host), "b"), Err(Denied::Forbidden));
        assert_eq!(can_kick(Role::Host, "a", Some(Role::Host), "a"), Err(Denied::SelfAction));
        assert_eq!(can_kick(Role::Host, "a", None, "z"), Err(Denied::NotMember));
    }

    #[test]
    fn lock_and_transfer_rules() {
        assert_eq!(can_lock(Role::Host), Ok(()));
        assert_eq!(can_lock(Role::Guest), Err(Denied::Forbidden));
        assert_eq!(can_transfer(Role::Host, "a", Some(Role::Guest), "b"), Ok(()));
        assert_eq!(can_transfer(Role::Guest, "b", Some(Role::Guest), "c"), Err(Denied::Forbidden));
        assert_eq!(can_transfer(Role::Host, "a", Some(Role::Host), "a"), Err(Denied::SelfAction));
        assert_eq!(can_transfer(Role::Host, "a", None, "z"), Err(Denied::NotMember));
    }

    #[test]
    fn host_cannot_abandon_a_squad_with_people_in_it() {
        assert_eq!(can_leave(Role::Host, 2), Err(Denied::Forbidden));
        assert_eq!(can_leave(Role::Host, 1), Ok(()));
        assert_eq!(can_leave(Role::Guest, 9), Ok(()));
    }

    #[test]
    fn friend_rules() {
        assert_eq!(can_friend("a", "a", true, false), Err(Denied::SelfAction));
        assert_eq!(can_friend("a", "b", false, false), Err(Denied::Forbidden));
        assert_eq!(can_friend("a", "b", true, false), Ok(()));
        assert_eq!(can_friend("a", "b", false, true), Ok(()));
    }

    #[test]
    fn devices_sign_out_rules() {
        assert!(can_revoke_device(true, false, true));
        assert!(!can_revoke_device(false, false, true)); // a club PC cannot sign out the phone
        assert!(can_revoke_device(false, true, true)); // but can sign itself out
        assert!(!can_revoke_device(true, false, false)); // never somebody else's device
    }
}
