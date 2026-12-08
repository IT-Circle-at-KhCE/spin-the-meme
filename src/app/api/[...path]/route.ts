import { createApi } from "../../../../server/api.ts";
import { Store } from "../../../../server/store.ts";

let api: ReturnType<typeof createApi> | undefined;

function handle(request: Request) {
  api ??= createApi(new Store());
  return api(request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
