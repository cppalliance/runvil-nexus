# Workspace

Owns active workspace routing, Home and Inbox dashboards, file import, the DOM-independent autosave state machine, private Markdown draft editing, snapshot sharing, and live review or direct-message conversations. Refuses to own authentication or installation administration. Autosave serializes requests and never clears dirty state using an earlier response after newer edits arrive.
