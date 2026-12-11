# S-105: Unsubscribe page

Milestone: P07-S02 task 5 (web side of one-click unsubscribe) · FR-NOT-04. Builds on S-104.

- New public page `/unsubscribe?token=` in the sign-in layout. Opening it only checks the link (`GET`), names the category in plain words and offers one Unsubscribe button (`POST`). Link scanners and previews never unsubscribe anyone.
- After pressing, it confirms that the category's email stops, that the bell still shows these notifications, and that account email (password resets, invitations) always arrives.
- A missing or rejected token shows one plain message with a way to sign in, and no button. A failed press can be retried.

Acceptance: SC-NOT-018. The email footer that links here comes with notification email (next slice).
