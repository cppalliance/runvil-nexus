// Exercise the release bundle behind Caddy without publishing ports or using ACME.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const project = "nexus-release-" + randomUUID();
const host = "nexus.example.test";
const cwd = ".local/release";
const env = {
  ...process.env, NEXUS_DOMAIN: host, POSTGRES_PASSWORD: randomUUID(),
  NEXUS_IMAGE: readFileSync(cwd+"/image.txt","utf8").trim()
};
const caddy = readFileSync(cwd+"/Caddyfile","utf8");
const input = [
  "services:", "  caddy:", "    ports: !reset []",
  "    volumes: !override", "      - tls:/data", "      - config:/config",
  "    networks:", "      edge:", "        aliases: [nexus.example.test]", "    configs:", "      - source: testconfig", "        target: /etc/caddy/Caddyfile",
  "configs:", "  testconfig:", "    content: |", "      {", "          local_certs", "      }",
  ...caddy.replaceAll("$",()=> "$$").split("\n").map(s=>"      "+s)
].join("\n")+"\n";
function compose(...args){
  return execFileSync("docker",["compose","-p",project,"-f","compose.yaml","-f","-",...args],
    {input,env,cwd,windowsHide:true,encoding:"utf8"}).trim();
}
const config=JSON.parse(compose("config","--format","json"));
for (const service of Object.values(config.services)) assert.ok(!service.ports?.length);
try {
  compose("up","-d","--wait");
  const check=(url)=>compose("exec","-T","caddy","wget","-qO-","--no-check-certificate",url);
  let me;
  for(let n=0;n<20;n++){
    try{
      me=JSON.parse(check("https://nexus.example.test/api/v1/me").trim());
      break;
    }catch{await wait(500)}
  }
  assert.ok(me && !me.demo && !me.local && !me.claimed && !me.configured);
  assert.equal(check("http://nexus:8080/health"),"ok");
  // A release built with different line endings will block the next SQLx migration.
  const applied = compose("exec", "-T", "db", "psql", "-U", "nexus", "-Atc",
    "SELECT version, encode(checksum,'hex') FROM _sqlx_migrations WHERE success ORDER BY version");
  const expected = readdirSync("migrations").filter(name => name.endsWith(".sql")).sort().map(name => {
    const sql = readFileSync("migrations/" + name, "utf8");
    assert.ok(!sql.includes("\r"), name + " must use LF");
    return Number(name.split("_")[0]) + "|" + createHash("sha384").update(sql).digest("hex");
  });
  assert.deepEqual(applied.split(/\r?\n/), expected);
  assert.match(compose("exec","-T","nexus","nexus","admin-link").split("#")[0],/^https:\/\/nexus\.example\.test\/$/);
  console.log("Release verified with a clean database, HTTPS, no published test ports and local identities disabled.");
} finally { compose("down","--volumes"); }
