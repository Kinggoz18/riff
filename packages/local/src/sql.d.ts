declare module "*.sql?raw" { const sql: string; export default sql; }

declare module "ffprobe-static" { const probe: { path: string }; export default probe; }
