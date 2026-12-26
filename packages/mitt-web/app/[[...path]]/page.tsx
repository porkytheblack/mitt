import { App } from "@/components/App";

// One page for the whole app: `/` is home, `/new?project=<id>` starts a
// session, `/s/<project>/<session>` is one (lib/routes.ts). The app moves
// between them in place, without reloading.
export default function Page() {
  return <App />;
}
