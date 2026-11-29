// A stand-in for a model that speaks a word (e2e/jobs.spec.ts): a test tone, repeated to about 900 KB so the sound is
// past the 512 KB vault.file took before 11-29. Reads the job on stdin, writes the file in $JOB_OUT, prints what it made.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const job = JSON.parse(readFileSync(0, "utf8"));
const tone = readFileSync(new URL("./tone.mp3", import.meta.url));
const copies = Math.ceil((900 * 1024) / tone.length);
const word = String(job.target?.path ?? "word").split("/").pop().replace(/[^\p{L}\p{N}-]/gu, "") || "word";
writeFileSync(join(process.env.JOB_OUT, `${word}.mp3`), Buffer.concat(Array(copies).fill(tone)).subarray(0, 900 * 1024));
console.log(JSON.stringify({ files: [{ file: `${word}.mp3`, type: "audio/mpeg", field: "sound" }], note: "a test tone" }));
