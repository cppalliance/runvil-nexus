# App Source

Every shipped client module and component stylesheet lives here, organized into vertical feature subdirectories that co-locate state, views, actions, and styles so one feature changes in one place. Only document markup, application startup, the root stylesheet hub, and the lazy editor chunk entry stay at this root.

- Start every handwritten script module with a Scope line naming the single decision it owns and an Excludes line naming the neighbor that owns the nearest tempting addition.
- Never add re-export barrel files inside application source; import directly from the owning module.
- Never import stylesheets from script modules; the root stylesheet hub owns cascade layers and imports every feature stylesheet.
- Keep state transitions independent of the DOM whenever unit tests should drive them directly.
