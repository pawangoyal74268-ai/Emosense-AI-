// EmoSense AI — Environment & Configuration Preloader
// Ensures .env.local and .env are parsed and available before ES modules evaluate.
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "../..");

// 1. Load .env.local first with override: true so local dev secrets & test database take precedence
const envLocalPath = path.join(projectRoot, ".env.local");
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath, override: true });
}

// 2. Load standard .env as fallback for non-overridden defaults
const envPath = path.join(projectRoot, ".env");
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

export { projectRoot };
export default process.env;
