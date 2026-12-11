export default async () => {
  return new Response(JSON.stringify({ ok: true, service: "file-vault-pro", time: new Date().toISOString() }), {
    headers: { "content-type": "application/json" },
  });
};
