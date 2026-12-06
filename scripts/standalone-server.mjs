// Next's standalone `server.js` serves `public/` from beside itself only when RIFF_PUBLIC_DIR says where that is. The line that
// sets it goes right after Next's own opening lines: in an ES module build those lines define `path`, `require` and `__dirname`,
// so anything placed above them cannot use them, and the server would stop at its first line. Every server Next writes, ES
// module or CommonJS, defines `dir` from `path` and `__dirname` once its opening lines are done.
const AFTER = "const dir = path.join(__dirname)";
const LINE = "process.env.RIFF_PUBLIC_DIR ||= path.join(__dirname, 'public')";

/** The server with RIFF_PUBLIC_DIR set to its own `public/` unless the environment already names one. */
export function withPublicDir(server) {
  if (server.includes(LINE)) return server;
  const at = server.indexOf(AFTER);
  if (at === -1) throw new Error(`Next's standalone server.js no longer has "${AFTER}", so RIFF_PUBLIC_DIR cannot be set in it. Update scripts/standalone-server.mjs for this version of Next.`);
  const end = at + AFTER.length;
  return `${server.slice(0, end)}\n${LINE}${server.slice(end)}`;
}
