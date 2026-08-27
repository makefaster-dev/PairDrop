import fs from "fs";
import path from "path";
import zlib from "zlib";

// Compressible static file types served from public/
const COMPRESSIBLE = {
    ".html": "text/html; charset=UTF-8",
    ".css": "text/css; charset=UTF-8",
    ".js": "text/javascript; charset=UTF-8",
    ".json": "application/json; charset=UTF-8",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=UTF-8",
    ".webmanifest": "application/manifest+json; charset=UTF-8",
    ".ttf": "font/ttf"
};

// Compress each static asset once at the densest level and keep the bytes in
// memory (keyed by mtime, so an updated file is re-compressed). Assets here
// are small enough that this stays a few MB in total.
const cache = new Map();

function getCompressed(filePath, encoding, stats) {
    const key = `${filePath}:${encoding}`;
    const entry = cache.get(key);
    if (entry && entry.mtimeMs === stats.mtimeMs) return entry.buffer;

    const raw = fs.readFileSync(filePath);
    const buffer = encoding === "br"
        ? zlib.brotliCompressSync(raw, {
            params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length
            }
        })
        : zlib.gzipSync(raw, { level: 9 });

    cache.set(key, { mtimeMs: stats.mtimeMs, buffer });
    return buffer;
}

export default function staticCompression(publicRoot) {
    return (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();

        let pathname;
        try {
            pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
        } catch {
            return next();
        }
        if (pathname.endsWith("/")) pathname += "index.html";

        const ext = path.extname(pathname).toLowerCase();
        const contentType = COMPRESSIBLE[ext];
        if (!contentType) return next();

        const filePath = path.join(publicRoot, pathname);
        // never serve outside the public root
        if (!filePath.startsWith(publicRoot + path.sep)) return next();

        const accepts = (req.headers["accept-encoding"] || "").toLowerCase();
        const encoding = accepts.includes("br") ? "br" : accepts.includes("gzip") ? "gzip" : null;
        if (!encoding) return next();

        let stats;
        try {
            stats = fs.statSync(filePath);
        } catch {
            return next();
        }
        if (!stats.isFile()) return next();

        const etag = `W/"${stats.size.toString(16)}-${stats.mtimeMs.toString(16)}-${encoding}"`;
        res.setHeader("Vary", "Accept-Encoding");
        res.setHeader("ETag", etag);
        res.setHeader("Last-Modified", stats.mtime.toUTCString());
        res.setHeader("Cache-Control", "public, max-age=0");

        if (req.headers["if-none-match"] === etag) {
            res.status(304).end();
            return;
        }

        const buffer = getCompressed(filePath, encoding, stats);
        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Encoding", encoding);
        res.setHeader("Content-Length", buffer.length);
        res.status(200).end(req.method === "HEAD" ? undefined : buffer);
    };
}
