import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const srcDir = path.join(root, "src");
const distDir = path.join(root, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, dstPath);
    else fs.copyFileSync(srcPath, dstPath);
  }
}

copyDir(srcDir, distDir);

// If a built frontend exists at ../web/dist, copy it into server/dist/public
const webDist = path.resolve(root, "..", "web", "dist");
const publicDir = path.join(distDir, "public");
if (fs.existsSync(webDist)) {
  fs.rmSync(publicDir, { recursive: true, force: true });
  copyDir(webDist, publicDir);
  console.log("✅ Copied web/dist into server/dist/public");
} else {
  console.log("ℹ️ No web/dist found (frontend not built yet). Server will run API only.");
}

console.log("✅ Server build complete.");
