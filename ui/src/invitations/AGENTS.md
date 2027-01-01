# Invitations

Owns the invitations management view, history rows, single-use manual invitation link dialogs, SMTP sender status cards, CSV credential parsing, and mail setup modals. Refuses to own sign-in provider configuration or member admission decisions. Pure CSV credential parsing stays decoupled from the DOM so unit tests verify rejection of non-SMTP exports directly.
