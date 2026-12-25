// Serve only the prototype and its named assets on loopback.
const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http");
const root = path.resolve(__dirname, "../../.."),
  modules = path.join(root, ".local/workspace-demo/node_modules");
const esbuild = require(path.join(root, "web/node_modules/esbuild"));
const assets = {
  "/": ["text/html", "plans/mockups/workspace/index.html"],
  "/style.css": ["text/css", "plans/mockups/workspace/style.css"],
  "/team.jpg": ["image/jpeg", "design/images/team.jpg"],
  "/landscape.jpg": ["image/jpeg", "design/images/overview.jpg"],
  "/hero.jpg": ["image/jpeg", "web/hero.jpg"],
  "/vinnie.png": ["image/png", "web/docs/vinnie.png"],
  "/favicon.png": ["image/png", "web/docs/branding/favicon-48.png"],
  "/inter.woff2": [
    "font/woff2",
    "web/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  ],
};
http
  .createServer((req, res) => {
    const url = req.url;
    try {
      let type, data;
      if (url === "/demo.js") {
        type = "text/javascript";
        data = esbuild.buildSync({
          entryPoints: [path.join(__dirname, "demo.js")],
          nodePaths: [modules, path.join(root, "web/node_modules")],
          bundle: true,
          write: false,
          minify: true,
        }).outputFiles[0].contents;
      } else if (Object.hasOwn(assets, url)) {
        const [mime, file] = assets[url];
        type = mime;
        data = fs.readFileSync(path.join(root, file));
      } else {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": type + "; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(data);
    } catch (err) {
      console.error(err);
      res.writeHead(500).end();
    }
  })
  .listen(4178, "127.0.0.1", () => console.log("http://127.0.0.1:4178/"));
