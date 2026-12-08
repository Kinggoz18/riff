import { httpError, runStorageTest } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      kind?: "local" | "s3";
      localDir?: string;
      bucket?: string;
      region?: string;
      endpoint?: string;
      pathStyle?: boolean;
      accessKeyId?: string;
      secretAccessKey?: string;
    };
    const result = await runStorageTest({
      kind: body.kind === "s3" ? "s3" : "local",
      localDir: body.localDir,
      bucket: body.bucket,
      region: body.region,
      endpoint: body.endpoint,
      pathStyle: body.pathStyle,
      accessKeyId: body.accessKeyId,
      secretAccessKey: body.secretAccessKey,
    });
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
