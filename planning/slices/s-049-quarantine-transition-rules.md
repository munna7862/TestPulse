# S-049: Define quarantine transition rules

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-004/005.

When a caller starts a new quarantine with a reason, the rules return an ACTIVE transition. ACTIVE can move to INVESTIGATING. Either open state can be resolved with a closing note or dismissed with a reason. Blank notes do not satisfy required text. A closed record cannot move again, including back to ACTIVE; re-quarantine is a separate creation.

Return only the normalized decision or a typed rejection; do not mutate state. Actor, timestamp, authorization, assignee validation and the atomic audit insert belong to persistence and API follow-ups (SC-QUA-014). No route, migration, event, or UI changes here.

Contracts: master plan §§5.1, 6 and 7; P06-S02 tasks 1–6. Test every possible start/target combination and required-text boundary.
