import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const template = new URL("../server/.env.example", import.meta.url);
const destination = new URL("../server/.env", import.meta.url);
const source = await readFile(template, "utf8");
const placeholder = "SESSION_SECRET=replace-with-at-least-32-random-characters";
if (!source.includes(placeholder))
  throw new Error(
    "Expected session secret placeholder missing from environment template.",
  );
const content = source.replace(
  placeholder,
  "SESSION_SECRET=" + randomBytes(48).toString("hex"),
);
try {
  await writeFile(destination, content, { flag: "wx", mode: 0o600 });
  console.log(
    "Created server/.env with a random session secret. Edit MONGODB_URI if using Atlas.",
  );
} catch (e) {
  if (e.code !== "EEXIST") throw e;
  console.log(
    "server/.env already exists. Your configuration was not changed.",
  );
}
console.log(
  "Start MongoDB, then run npm install and npm run dev. Open http://127.0.0.1:5173.",
);
