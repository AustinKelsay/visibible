import assert from "node:assert/strict";
import { bytes } from "./reader-size.mjs";

assert.ok(bytes < 150000, "Initial scripts must be below 150,000 gzip bytes");
