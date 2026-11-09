import React, { lazy, Suspense, type ComponentType } from "react";

// React's actual lazy mounting in the standalone browser component harness.
export default function dynamic<P extends object>(load: () => Promise<ComponentType<P>>, options: { loading: ComponentType }) {
  const Entry = lazy(async () => ({ default: await load() }));
  const Loading = options.loading;
  return function Dynamic(props: P) { return <Suspense fallback={<Loading />}><Entry {...props} /></Suspense>; };
}
