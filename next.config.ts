import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The app has no server side: no route handlers, no server actions, no
  // dynamic routes, one page. `next build` was already prerendering it as
  // static content, so this makes the output match what the app actually is -
  // a folder of files any web server can serve - rather than a Node server
  // that happens never to be asked to do anything.
  //
  // Consequence worth knowing: `next start` does not serve an exported app.
  // Use `npm run serve:static` instead, which is also what the e2e suite's
  // static project runs against.
  output: "export",
};

export default nextConfig;
