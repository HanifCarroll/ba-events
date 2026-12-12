// Bun preload for the subprocess tests. No traffic leaves the fixture.
globalThis.fetch = async (url) => {
  if (process.env.COLLECT_FIXTURE === "unfinished")
    return new Promise<Response>(() => {});
  switch (new URL(String(url)).pathname) {
    case "/intake/collection/policy":
      return Response.json({
        collection_enabled: true,
        run_cap_usd: 1,
        monthly_cap_usd: 5,
      });
    case "/intake/collection/reserve":
      return Response.json({
        fresh: false,
        id: "reservation",
        apify_run_id: "synthetic-run",
        actor: "apify~instagram-profile-scraper",
        input: { usernames: ["synthetic_venue"] },
      });
    case "/intake/collection/latest":
      return Response.json(null);
    case "/intake/collection/observe":
      return Response.json({ id: "observation" });
    case "/intake/collection/positions":
      return Response.json([]);
    case "/intake/collection/run":
      return Response.json({ month: { charged_usd: 0.0023 } });
    case "/intake/collection/source-polls":
      return Response.json(null);
    case "/intake/collection/missing-media":
      return Response.json([]);
    default:
      throw new Error("Unexpected request in collect fixture");
  }
};
