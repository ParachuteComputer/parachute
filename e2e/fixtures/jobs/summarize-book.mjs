// A stand-in for a model that summarizes a book (e2e/jobs.spec.ts): the book's first sentence, as a summary record
// beside it. Reads the job on stdin and prints the record to make.
import { readFileSync } from "node:fs";
const job = JSON.parse(readFileSync(0, "utf8"));
const title = job.target.path.slice(job.target.path.lastIndexOf("/") + 1);
const first = String(job.target.body).split(/(?<=\.)\s/)[0];
console.log(JSON.stringify({ create: { path: `Summaries/${title}`, body: `In short: ${first}`, types: ["summary"], fields: { of: job.target.id, by: "a stub" } }, note: "one summary" }));
