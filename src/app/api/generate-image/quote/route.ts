import { handleImageRequest } from "@/app/api/generate-image/handler";

export const dynamic = "force-dynamic";

// The estimate and maximum charge for one image (#60): the same checks, admission and assembly as generation, with no request
// record, reservation or model call.
export async function POST(request: Request) { return handleImageRequest(request, "quote"); }
