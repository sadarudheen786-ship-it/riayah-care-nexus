// Read by Nitro at build time, next to the options @lovable.dev/vite-tanstack-config passes.
// wrangler.json (merged into the generated Worker config) adds the AI binding and the cron
// trigger; this plugin handles that cron. See src/server-plugins/scheduled-jobs.ts.
export default {
  plugins: ["./src/server-plugins/scheduled-jobs.ts"],
};
