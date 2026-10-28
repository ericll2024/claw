export async function onRequest(context) {
  const { request, env } = context;
  const api = await import("../api/[[path]].js");
  return api.onRequest(context);
}
