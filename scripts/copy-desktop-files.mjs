// Copies the files the compiled desktop backend reads at run time, which tsc leaves behind.

import { cpSync } from "node:fs";
import path from "node:path";

import { ROOT } from "./setup.mjs";

const from = path.join(ROOT, "desktop", "backend");
const to = path.join(ROOT, "desktop", "dist", "desktop", "backend");
cpSync(path.join(from, "schema.sql"), path.join(to, "schema.sql"));
cpSync(path.join(from, "fonts"), path.join(to, "fonts"), { recursive: true });
