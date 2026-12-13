import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const path = ".env.local";
const config = parseEnv(readFileSync(path, "utf8"));
assert.equal(config.NEXT_PUBLIC_CONVEX_URL, "http://127.0.0.1:3390");
assert.match(config.CONVEX_DEPLOYMENT, /^anonymous:/);
assert.ok(!config.SESSION_SECRET && !config.CONVEX_SERVER_SECRET, "Already initialized");
const secret = () => randomBytes(32).toString("hex");
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = key => ({ ...key.export({ format: "jwk" }), kid: "visibible-v3", alg: "RS256", use: "sig" });
const origin = "http://127.0.0.1:3219";
const common = {
  CONVEX_SERVER_SECRET: secret(),
  ADMIN_PASSWORD_SECRET: secret(),
  GUEST_AUTH_ISSUER: origin,
  GUEST_AUTH_AUDIENCE: "visibible-v3",
  GUEST_AUTH_JWKS: JSON.stringify({ keys: [jwk(publicKey)] }),
  NEXT_PUBLIC_APP_URL: origin,
};
const env = values => Object.entries(values).map(([key, value]) => key + "='" + value + "'\n").join("");
const backend = ".convex/reader.env";
writeFileSync(backend, env(common), { mode: 0o600, flag: "wx" });
execFileSync("node_modules/.bin/convex", ["env", "set", "--from-file", backend], {
  env: { ...process.env, CONVEX_AGENT_MODE: "anonymous", CONVEX_DEPLOYMENT: config.CONVEX_DEPLOYMENT },
  stdio: "inherit",
});
chmodSync(path, 0o600);
appendFileSync(path, "\n" + env({
  ...common,
  SESSION_SECRET: secret(),
  IP_HASH_SECRET: secret(),
  ADMIN_PASSWORD: secret(),
  GUEST_AUTH_PRIVATE_JWK: JSON.stringify(jwk(privateKey)),
  NEXT_PUBLIC_LOCAL_ASK: "true",
}));
