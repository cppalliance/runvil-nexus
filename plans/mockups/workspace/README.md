# Runvil Nexus workspace study

From the repository root, with Node.js installed, run the following in PowerShell. Skip the first command if the web dependencies are already installed.

```powershell
npm.cmd ci --prefix web
npm.cmd install --prefix .local/workspace-demo @codemirror/commands@6.11.2 @codemirror/lang-markdown@6.5.3 @codemirror/language@6.13.1 @codemirror/state@6.7.6 @codemirror/view@6.44.5 @lezer/highlight@1.2.5 lucide@0.468.0
node plans/mockups/workspace/preview.cjs
```

Open [the local demo](http://127.0.0.1:4178/) and follow the [review plan](../../2026-12-25-1-browser-workspace.plan.md). Stop the server with Ctrl+C.

Use **Live review** to jump to the discussion or **Try a sample** to start a draft. Use the top strip to change people, simulate a message or disconnect, and preview the README. Refresh to reset. Files stay in page memory. Use sample data only. Identity, presence, persistence, and network events are simulated within one tab.

## Screens

[Home](home.png) · [Editor](editor.png) · [Sharing](share.png) · [Discussion](tour.png) · [Inbox](inbox.png) · [README](readme.png)
