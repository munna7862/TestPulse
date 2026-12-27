# FR-GTM-03 · Ingestion OpenAPI reference

P11-S03, master plan §4.2 and ADR-007. Generate an offline OpenAPI 3.1 file from registered ingestion routes. Do not open a listener, contact a data store, expose private routes or change wire behavior. Bound generation to the five public operations. Fail on missing definitions, unsupported parameters or drift. Explain Zod refinements absent from JSON Schema.

SC-GTM-003 checks the committed artifact, method/path parity against the full app and synthetic authenticated calls with a disposable database. No interactive hosting, telemetry, deployment or publishing.
