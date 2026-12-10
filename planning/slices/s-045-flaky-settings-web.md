# S-045: Edit flaky detection in Project Settings

Milestone: P06-S01 · Risk: low (scoped form and validation)
Covers FR-FLK-06 and browser presentation of SC-FLK-011.

Admins and Owners can set the window, threshold, and exact tracked branches in the existing project form. Members and Viewers can read them but cannot edit. Invalid settings shall not be sent. Saving shall apply to the selected project only; a project switch shall reset form state and pending/error feedback. Explain default-branch fallback and that scoring uses new settings on the next analysis.

No API, scoring, or permission changes. Uses shared project PATCH validation.
Targeted browser coverage includes a pending-save switch, read-only Member/Viewer behavior, and light/dark axe; unit tests cover the detection input parser.
