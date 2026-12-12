# S-080: Safe, independently testable annotation feed view

P06-S03 · FR-ANN-01, FR-ANN-02 foundation.

- Render only a fixed allowlist of inline Markdown formatting (bold, italic, code) using React elements and text nodes. HTML, links, and unsupported syntax remain literal, not interpreted.
- Present a paginated feed with author attribution, creation and edit timestamps, loading/empty/error states and accessible page controls.
- No query wiring, mutation, shared case-detail page insertion or realtime subscriber changes until the coordinated handoff. Integration and browser coverage follow in the next slice.
