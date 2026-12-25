![The Runvil anvil racing toward the city](web/hero.jpg)

# Runvil Nexus

**Share the plan before you write the code.**

Drop a Markdown file into your browser. Edit it privately, then share a snapshot with a teammate. When Michael spots an older client that still needs the field you were about to remove, he can quote the line and explain why. You can revise the plan while the original discussion stays beside the words he read.

![A teammate flags a compatibility problem beside the migration plan in Runvil Nexus](plans/mockups/workspace/review.png)

## From a draft to a decision

- **Home** brings together recent files, incoming reviews and the people online right now.
- **Edit** Markdown in CodeMirror, preview the result or keep both panes open. Autosave protects one working copy. Choose **Save snapshot** when a change deserves a place in history.
- **Share** with named teammates. See who’s reading, discuss a passage and publish another revision when you’re ready.
- **Inbox** keeps direct messages and discussions available when you return. Click a teammate to talk privately, even if they’re offline.

## Try it locally

Start Docker with Linux containers. From this checkout on Windows, run PowerShell.

```powershell
.\Start-Nexus.ps1
```

Or use Docker Compose directly.

```sh
docker compose up -d --build --wait
docker compose exec nexus nexus admin-link
```

Open the private, single-use link and choose **Create administrator**. Return at [localhost:18080](http://localhost:18080). Select **Try a sample** on Home or [try a review in two windows](INSTALL.md#try-registration-in-two-windows).

**Keep local testing private and use sample data.** The default setup simulates identities. Follow the [installation and recovery guide](INSTALL.md) to configure real sign-in, email, backups and access policies.

[Read the field guide](design/README.md) · [Deploy your own server](deploy/README.md) · [Explore the workspace plan](plans/2026-12-25-1-browser-workspace.plan.md)
