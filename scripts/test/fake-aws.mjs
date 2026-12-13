#!/usr/bin/env node
// A stand-in for the aws CLI: answers from FAKE_AWS_FIXTURE (JSON: "service op" -> output, or
// {"$error": msg}) and logs every call to FAKE_AWS_LOG.
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_AWS_LOG, args.join(" ") + "\n");
const fx = JSON.parse(readFileSync(process.env.FAKE_AWS_FIXTURE, "utf8"));
const key = `${args[0]} ${args[1]}`;
const region = args.includes("--region") ? args[args.indexOf("--region") + 1] : null;
let out = fx[`${key} ${region}`] ?? fx[key];
if (key === "dynamodb describe-table") out = fx.tables[args[args.indexOf("--table-name") + 1]];
if (out && out.$error) { process.stderr.write(out.$error + "\n"); process.exit(254); }
process.stdout.write(out === undefined ? "{}" : JSON.stringify(out));
